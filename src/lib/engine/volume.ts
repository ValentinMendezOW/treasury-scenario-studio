import type {
  EntityId,
  MoneyAmount,
  Product,
  VolumeDirection,
  VolumeSensitivity,
} from "../domain";
import {
  fromMinorUnits,
  quantizeRate,
  toMinorUnits,
} from "./decimal";

export interface VolumeResponseInput {
  offeredRate: number;
  comparisonRate: number;
  elasticity: number;
  direction: VolumeDirection;
  lowerBoundMultiplier: number;
  upperBoundMultiplier: number;
}

export interface MigrationInstruction {
  fromProductId: EntityId;
  toProductId: EntityId;
  amount: MoneyAmount;
}

export interface AppliedMigration extends MigrationInstruction {
  amount: MoneyAmount;
}

export interface MigrationResult {
  balances: Record<EntityId, MoneyAmount>;
  flows: AppliedMigration[];
}

/**
 * Deposits respond to their own offered-rate advantage over competitors.
 * Floating lending responds to the actual borrower coupon after caps/floors.
 * Fixed lending retains its separate approved runoff/prepayment factor.
 */
export function productVolumeSignal(
  product: Product,
  clientRate: number,
  driverValue: number,
  baseDriverValue: number,
): number {
  if (![clientRate, driverValue, baseDriverValue, product.baseClientRate].every(Number.isFinite)) {
    throw new RangeError("product volume signals must be finite");
  }
  if (product.assetLiabilityType === "liability") {
    return (clientRate - driverValue) - (product.baseClientRate - baseDriverValue);
  }
  return product.rateType === "fixed"
    ? driverValue - baseDriverValue
    : clientRate - product.baseClientRate;
}

function validateBounds(lower: number, upper: number): void {
  if (!Number.isFinite(lower) || !Number.isFinite(upper)) {
    throw new RangeError("volume bounds must be finite");
  }
  if (lower < 0 || lower > 1 || upper < 1 || lower > upper) {
    throw new RangeError("volume bounds must satisfy 0 <= lower <= 1 <= upper");
  }
}

/**
 * Bounded S-shaped level response. A zero offered-rate gap returns 1. Positive
 * and negative signals approach their configured bounds without crossing them.
 */
export function boundedVolumeMultiplier(input: VolumeResponseInput): number {
  const {
    offeredRate,
    comparisonRate,
    elasticity,
    direction,
    lowerBoundMultiplier,
    upperBoundMultiplier,
  } = input;
  validateBounds(lowerBoundMultiplier, upperBoundMultiplier);
  if (![offeredRate, comparisonRate, elasticity].every(Number.isFinite)) {
    throw new RangeError("volume response inputs must be finite");
  }

  const directionSign = direction === "positive" ? 1 : -1;
  const signal = Math.tanh(
    directionSign * elasticity * (offeredRate - comparisonRate),
  );
  const multiplier =
    signal >= 0
      ? 1 + signal * (upperBoundMultiplier - 1)
      : 1 + signal * (1 - lowerBoundMultiplier);
  return quantizeRate(multiplier);
}

/** Same lag convention as rates, applied to a target balance multiplier. */
export function laggedVolumeMultipliers(
  targets: readonly number[],
  adjustmentLagMonths: number,
  initialMultiplier = 1,
): number[] {
  if (!Number.isInteger(adjustmentLagMonths) || adjustmentLagMonths < 0) {
    throw new RangeError("adjustment lag must be a non-negative integer");
  }
  let previous = initialMultiplier;
  return targets.map((target) => {
    previous =
      adjustmentLagMonths === 0
        ? target
        : previous + (target - previous) / adjustmentLagMonths;
    return quantizeRate(previous);
  });
}

export function volumeMultiplierFromSensitivity(
  offeredRate: number,
  comparisonRate: number,
  sensitivity: VolumeSensitivity,
): number {
  return boundedVolumeMultiplier({
    offeredRate,
    comparisonRate,
    elasticity: sensitivity.elasticity,
    direction: sensitivity.direction,
    lowerBoundMultiplier: sensitivity.lowerBoundMultiplier,
    upperBoundMultiplier: sensitivity.upperBoundMultiplier,
  });
}

/**
 * Applies explicit transfers in minor currency units. Transfers are capped at
 * the source balance, and total balances before and after are exactly equal.
 */
export function applyFungibleMigrations(
  openingBalances: Readonly<Record<EntityId, MoneyAmount>>,
  instructions: readonly MigrationInstruction[],
): MigrationResult {
  const balances = Object.fromEntries(
    Object.entries(openingBalances).map(([id, amount]) => [id, toMinorUnits(amount)]),
  ) as Record<EntityId, bigint>;
  const totalBefore = Object.values(balances).reduce((sum, value) => sum + value, 0n);
  const flows: AppliedMigration[] = [];

  for (const instruction of instructions) {
    if (instruction.fromProductId === instruction.toProductId) {
      throw new RangeError("migration source and destination must differ");
    }
    if (instruction.amount < 0 || !Number.isFinite(instruction.amount)) {
      throw new RangeError("migration amount must be a finite non-negative value");
    }
    if (!(instruction.fromProductId in balances)) {
      throw new RangeError(`unknown migration source: ${instruction.fromProductId}`);
    }
    if (!(instruction.toProductId in balances)) {
      throw new RangeError(`unknown migration destination: ${instruction.toProductId}`);
    }

    const requested = toMinorUnits(instruction.amount);
    const available = balances[instruction.fromProductId] ?? 0n;
    const applied = requested < available ? requested : available;
    balances[instruction.fromProductId] = available - applied;
    balances[instruction.toProductId] =
      (balances[instruction.toProductId] ?? 0n) + applied;
    if (applied > 0n) {
      flows.push({ ...instruction, amount: fromMinorUnits(applied) });
    }
  }

  const totalAfter = Object.values(balances).reduce((sum, value) => sum + value, 0n);
  if (totalAfter !== totalBefore) {
    throw new Error("migration conservation invariant failed");
  }
  return {
    balances: Object.fromEntries(
      Object.entries(balances).map(([id, amount]) => [id, fromMinorUnits(amount)]),
    ),
    flows,
  };
}
