import type {
  AssumptionSnapshot,
  AttributionBridge,
  EntityId,
  MigrationFlow,
  Product,
  RateSensitivity,
  ScenarioFactorPath,
  ScenarioResult,
  ScenarioRunOutput,
  ScenarioRunRequest,
  VolumeSensitivity,
} from "../domain";
import { quantizeMoney, sumMoney } from "./decimal";
import {
  aggregateAttribution,
  calculateNiiAttribution,
  calculateProductMonth,
} from "./nii";
import {
  calculateTargetClientRate,
  laggedConvergence,
} from "./rate";
import {
  applyFungibleMigrations,
  laggedVolumeMultipliers,
  volumeMultiplierFromSensitivity,
  type MigrationInstruction,
} from "./volume";

export const ENGINE_VERSION = "1.0.0";

function clonePlain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const nested of Object.values(value as Record<string, unknown>)) {
      deepFreeze(nested);
    }
  }
  return value;
}

/** Clone at the boundary so later edits cannot mutate an existing run input. */
export function createAssumptionSnapshot(
  input: AssumptionSnapshot,
): AssumptionSnapshot {
  validateSnapshot(input);
  return deepFreeze(clonePlain(input));
}

function validateSnapshot(snapshot: AssumptionSnapshot): void {
  if (!snapshot.version.trim()) throw new RangeError("snapshot version is required");
  const riskFactorIds = new Set<EntityId>();
  for (const factor of snapshot.riskFactors) {
    if (riskFactorIds.has(factor.id)) {
      throw new RangeError(`duplicate risk factor: ${factor.id}`);
    }
    if (!Number.isFinite(factor.baseValue)) {
      throw new RangeError(`invalid base value for risk factor: ${factor.id}`);
    }
    riskFactorIds.add(factor.id);
  }
  const productIds = new Set<EntityId>();
  for (const product of snapshot.products) {
    if (productIds.has(product.id)) throw new RangeError(`duplicate product: ${product.id}`);
    if (!Number.isFinite(product.currentBalance) || product.currentBalance < 0) {
      throw new RangeError(`invalid current balance for ${product.id}`);
    }
    if (!riskFactorIds.has(product.referenceRateId)) {
      throw new RangeError(`product references unknown risk factor: ${product.referenceRateId}`);
    }
    productIds.add(product.id);
  }
  for (const sensitivity of [
    ...snapshot.rateSensitivities,
    ...snapshot.volumeSensitivities,
  ]) {
    if (!productIds.has(sensitivity.productId)) {
      throw new RangeError(`sensitivity references unknown product: ${sensitivity.productId}`);
    }
  }
  for (const sensitivity of snapshot.volumeSensitivities) {
    if (!riskFactorIds.has(sensitivity.driverFactorId)) {
      throw new RangeError(
        `volume sensitivity references unknown factor: ${sensitivity.driverFactorId}`,
      );
    }
    if (sensitivity.migrationShare < 0 || sensitivity.migrationShare > 1) {
      throw new RangeError("migration share must be between zero and one");
    }
    if (
      sensitivity.migrationDestinationProductId !== null &&
      !productIds.has(sensitivity.migrationDestinationProductId)
    ) {
      throw new RangeError(
        `migration references unknown product: ${sensitivity.migrationDestinationProductId}`,
      );
    }
  }
  for (const sensitivity of snapshot.rateSensitivities) {
    if (
      sensitivity.competitorFactorId &&
      !riskFactorIds.has(sensitivity.competitorFactorId)
    ) {
      throw new RangeError(
        `rate sensitivity references unknown factor: ${sensitivity.competitorFactorId}`,
      );
    }
  }
}

function mapUniqueByProduct<T extends { productId: EntityId }>(
  values: readonly T[],
  label: string,
): Map<EntityId, T> {
  const map = new Map<EntityId, T>();
  for (const value of values) {
    if (map.has(value.productId)) {
      throw new RangeError(`duplicate ${label} for product: ${value.productId}`);
    }
    map.set(value.productId, value);
  }
  return map;
}

function buildFactorLookup(
  paths: readonly ScenarioFactorPath[],
  scenarioId: EntityId,
  horizonMonths: number,
): Map<string, number> {
  const values = new Map<string, number>();
  for (const path of paths) {
    if (path.scenarioId !== scenarioId) continue;
    if (!Number.isInteger(path.month) || path.month < 1 || path.month > horizonMonths) {
      throw new RangeError(`factor path month is outside the scenario horizon: ${path.month}`);
    }
    if (!Number.isFinite(path.value)) throw new RangeError("factor path value must be finite");
    const key = `${path.riskFactorId}:${path.month}`;
    if (values.has(key)) throw new RangeError(`duplicate factor path point: ${key}`);
    values.set(key, path.value);
  }
  return values;
}

function buildStructuralBalances(product: Product, horizonMonths: number): number[] {
  const runoff = product.monthlyRunoffRate ?? 0;
  if (!Number.isFinite(runoff) || runoff < 0 || runoff > 1) {
    throw new RangeError(`monthly runoff for ${product.id} must be between zero and one`);
  }
  const balances: number[] = [];
  let balance = quantizeMoney(product.currentBalance);
  for (let month = 0; month < horizonMonths; month += 1) {
    balance = quantizeMoney(balance * (1 - runoff));
    balances.push(balance);
  }
  return balances;
}

function ratePathsForProduct(
  product: Product,
  sensitivity: RateSensitivity | undefined,
  factorValue: (factorId: EntityId, month: number) => number,
  baseFactorValue: (factorId: EntityId) => number,
  hasFactor: (factorId: EntityId) => boolean,
  horizonMonths: number,
): { scenario: number[]; baseline: number[] } {
  if (!sensitivity) {
    return {
      scenario: Array(horizonMonths).fill(product.baseClientRate) as number[],
      baseline: Array(horizonMonths).fill(product.baseClientRate) as number[],
    };
  }
  const baseReferenceRate = baseFactorValue(product.referenceRateId);
  const baseCompetitorRate = sensitivity.competitorFactorId
    ? baseFactorValue(sensitivity.competitorFactorId)
    : undefined;
  const betaMultiplierFactorId = `${product.id}-beta-multiplier`;
  const hasBetaMultiplier = hasFactor(betaMultiplierFactorId);
  const baseBetaMultiplier = hasBetaMultiplier
    ? baseFactorValue(betaMultiplierFactorId)
    : 1;
  const scenarioTargets = Array.from({ length: horizonMonths }, (_, index) => {
    const month = index + 1;
    const betaMultiplier = hasBetaMultiplier
      ? factorValue(betaMultiplierFactorId, month)
      : 1;
    const monthlySensitivity = betaMultiplier === 1
      ? sensitivity
      : {
          ...sensitivity,
          betaLow: sensitivity.betaLow * betaMultiplier,
          betaMid: sensitivity.betaMid * betaMultiplier,
          betaHigh: sensitivity.betaHigh * betaMultiplier,
        };
    // A competitive-beta scenario makes the approved competitor factor the
    // marginal pricing driver for administered savings; otherwise its normal
    // policy-rate relationship remains intact.
    const referenceFactorId = sensitivity.competitorFactorId && betaMultiplier !== baseBetaMultiplier
      ? sensitivity.competitorFactorId
      : product.referenceRateId;
    return calculateTargetClientRate({
      product,
      sensitivity: monthlySensitivity,
      baseReferenceRate: baseFactorValue(referenceFactorId),
      scenarioReferenceRate: factorValue(referenceFactorId, month),
      competitorRate: sensitivity.competitorFactorId
        ? factorValue(sensitivity.competitorFactorId, month)
        : undefined,
      baseCompetitorRate,
    });
  });
  const baselineTarget = calculateTargetClientRate({
    product,
    sensitivity,
    baseReferenceRate,
    scenarioReferenceRate: baseReferenceRate,
    competitorRate: baseCompetitorRate,
    baseCompetitorRate,
  });
  return {
    scenario: laggedConvergence(
      product.baseClientRate,
      scenarioTargets,
      sensitivity.lagMonths,
    ),
    baseline: laggedConvergence(
      product.baseClientRate,
      Array(horizonMonths).fill(baselineTarget) as number[],
      sensitivity.lagMonths,
    ),
  };
}

function volumePathForProduct(
  product: Product,
  sensitivity: VolumeSensitivity | undefined,
  scenarioClientRates: readonly number[],
  factorValue: (factorId: EntityId, month: number) => number,
  baseFactorValue: (factorId: EntityId) => number,
  horizonMonths: number,
): number[] {
  if (!sensitivity) return Array(horizonMonths).fill(1) as number[];
  const baseSpread = product.baseClientRate - baseFactorValue(sensitivity.driverFactorId);
  const targets = Array.from({ length: horizonMonths }, (_, index) => {
    if (product.assetLiabilityType === "asset") {
      // Asset utilization/prepayment responds to an absolute move in its
      // approved driver. Using a client-rate spread would cancel exactly for
      // floating-rate products whose coupon follows that same driver.
      return volumeMultiplierFromSensitivity(
        factorValue(sensitivity.driverFactorId, index + 1) -
          baseFactorValue(sensitivity.driverFactorId),
        0,
        sensitivity,
      );
    }
    const scenarioSpread =
      (scenarioClientRates[index] ?? product.baseClientRate) -
      factorValue(sensitivity.driverFactorId, index + 1);
    return volumeMultiplierFromSensitivity(
      scenarioSpread - baseSpread,
      0,
      sensitivity,
    );
  });
  return laggedVolumeMultipliers(
    targets,
    sensitivity.adjustmentLagMonths,
  );
}

export function runScenario(request: ScenarioRunRequest): ScenarioRunOutput {
  if (!Number.isInteger(request.scenario.horizonMonths) || request.scenario.horizonMonths < 1) {
    throw new RangeError("scenario horizon must be a positive integer");
  }
  if (request.scenario.status !== "confirmed") {
    throw new RangeError("scenario must be confirmed before calculation");
  }
  if (
    request.factorPaths.some(
      (path) => path.scenarioId === request.scenario.id && !path.userConfirmed,
    )
  ) {
    throw new RangeError("all supplied scenario factor paths must be confirmed");
  }
  const snapshot = createAssumptionSnapshot(request.snapshot);
  const horizon = request.scenario.horizonMonths;
  const factorRows = buildFactorLookup(
    request.factorPaths,
    request.scenario.id,
    horizon,
  );
  const riskFactors = new Map(snapshot.riskFactors.map((factor) => [factor.id, factor]));
  const baseFactorValue = (factorId: EntityId): number => {
    const factor = riskFactors.get(factorId);
    if (!factor) throw new RangeError(`unknown risk factor: ${factorId}`);
    return factor.baseValue;
  };
  const factorValue = (factorId: EntityId, month: number): number =>
    factorRows.get(`${factorId}:${month}`) ?? baseFactorValue(factorId);

  const rateSensitivities = mapUniqueByProduct(
    snapshot.rateSensitivities,
    "rate sensitivity",
  );
  const volumeSensitivities = mapUniqueByProduct(
    snapshot.volumeSensitivities,
    "volume sensitivity",
  );
  const structuralBalances = new Map(
    snapshot.products.map((product) => [
      product.id,
      buildStructuralBalances(product, horizon),
    ]),
  );
  const rates = new Map(
    snapshot.products.map((product) => [
      product.id,
      ratePathsForProduct(
        product,
        rateSensitivities.get(product.id),
        factorValue,
        baseFactorValue,
        (factorId) => riskFactors.has(factorId),
        horizon,
      ),
    ]),
  );
  const volumeMultipliers = new Map(
    snapshot.products.map((product) => [
      product.id,
      volumePathForProduct(
        product,
        volumeSensitivities.get(product.id),
        rates.get(product.id)?.scenario ?? [],
        factorValue,
        baseFactorValue,
        horizon,
      ),
    ]),
  );

  const results: ScenarioResult[] = [];
  const migrations: MigrationFlow[] = [];
  const bridges: AttributionBridge[] = [];
  const priorMigrationStock = new Map<string, number>();
  const baselinePrevious = Object.fromEntries(
    snapshot.products.map((product) => [product.id, product.currentBalance]),
  ) as Record<EntityId, number>;
  const scenarioPrevious = { ...baselinePrevious };

  for (let month = 1; month <= horizon; month += 1) {
    const preliminaryBalances: Record<EntityId, number> = {};
    const migrationInstructions: MigrationInstruction[] = [];
    const displayedMigrationFlows: MigrationFlow[] = [];

    for (const product of snapshot.products) {
      const baselineClosing = structuralBalances.get(product.id)?.[month - 1];
      if (baselineClosing === undefined) throw new Error("structural balance path missing");
      const multiplier = volumeMultipliers.get(product.id)?.[month - 1] ?? 1;
      const desiredClosing = quantizeMoney(baselineClosing * multiplier);
      const sensitivity = volumeSensitivities.get(product.id);
      const destination = sensitivity?.migrationDestinationProductId;
      const decline = Math.max(0, baselineClosing - desiredClosing);
      const migrationAmount = quantizeMoney(
        decline * (destination ? (sensitivity?.migrationShare ?? 0) : 0),
      );

      // Add the internal portion back before applying the explicit transfer.
      preliminaryBalances[product.id] = quantizeMoney(
        desiredClosing + migrationAmount,
      );
      if (destination && migrationAmount > 0) {
        const migrationKey = `${product.id}->${destination}`;
        const priorStock = priorMigrationStock.get(migrationKey) ?? 0;
        const stockChange = quantizeMoney(migrationAmount - priorStock);
        migrationInstructions.push({
          fromProductId: product.id,
          toProductId: destination,
          amount: migrationAmount,
        });
        if (stockChange !== 0) {
          displayedMigrationFlows.push({
            month,
            fromProductId: stockChange > 0 ? product.id : destination,
            toProductId: stockChange > 0 ? destination : product.id,
            amount: Math.abs(stockChange),
          });
        }
        priorMigrationStock.set(migrationKey, migrationAmount);
      } else if (destination) {
        const migrationKey = `${product.id}->${destination}`;
        const priorStock = priorMigrationStock.get(migrationKey) ?? 0;
        if (priorStock > 0) {
          displayedMigrationFlows.push({
            month,
            fromProductId: destination,
            toProductId: product.id,
            amount: priorStock,
          });
          priorMigrationStock.set(migrationKey, 0);
        }
      }
    }

    const migrated = applyFungibleMigrations(
      preliminaryBalances,
      migrationInstructions,
    );
    migrations.push(...displayedMigrationFlows);

    for (const product of snapshot.products) {
      const baselineClosing = structuralBalances.get(product.id)?.[month - 1];
      const scenarioClosing = migrated.balances[product.id];
      const ratePath = rates.get(product.id);
      if (
        baselineClosing === undefined ||
        scenarioClosing === undefined ||
        ratePath === undefined
      ) {
        throw new Error(`calculation path missing for product: ${product.id}`);
      }
      const scenarioRate = ratePath.scenario[month - 1] ?? product.baseClientRate;
      const baselineRate = ratePath.baseline[month - 1] ?? product.baseClientRate;
      const scenarioMonth = calculateProductMonth(
        scenarioPrevious[product.id] ?? product.currentBalance,
        scenarioClosing,
        scenarioRate,
        product.assetLiabilityType,
      );
      const baselineMonth = calculateProductMonth(
        baselinePrevious[product.id] ?? product.currentBalance,
        baselineClosing,
        baselineRate,
        product.assetLiabilityType,
      );
      const attribution = calculateNiiAttribution(
        baselineMonth.averageBalance,
        baselineRate,
        scenarioMonth.averageBalance,
        scenarioRate,
        product.assetLiabilityType,
      );
      bridges.push(attribution);
      results.push({
        runId: request.runId,
        productId: product.id,
        month,
        openingBalance: scenarioMonth.openingBalance,
        averageBalance: scenarioMonth.averageBalance,
        balance: scenarioClosing,
        clientRate: scenarioRate,
        referenceRate: factorValue(product.referenceRateId, month),
        interestAmount: scenarioMonth.interestAmount,
        niiContribution: scenarioMonth.niiContribution,
        volumeChange: quantizeMoney(scenarioClosing - baselineClosing),
        priceEffect: attribution.priceEffect,
        volumeEffect: attribution.volumeEffect,
        interactionEffect: attribution.interactionEffect,
        baselineNii: attribution.baselineNii,
      });
      baselinePrevious[product.id] = baselineClosing;
      scenarioPrevious[product.id] = scenarioClosing;
    }
  }

  const monthlyPortfolio = Array.from({ length: horizon }, (_, index) => {
    const month = index + 1;
    const monthly = results.filter((result) => result.month === month);
    const baselineNii = sumMoney(monthly.map((result) => result.baselineNii));
    const scenarioNii = sumMoney(monthly.map((result) => result.niiContribution));
    return {
      month,
      baselineNii,
      scenarioNii,
      niiChange: quantizeMoney(scenarioNii - baselineNii),
      openingBalance: sumMoney(monthly.map((result) => result.openingBalance)),
      closingBalance: sumMoney(monthly.map((result) => result.balance)),
    };
  });

  return {
    run: {
      id: request.runId,
      scenarioId: request.scenario.id,
      assumptionSnapshotVersion: snapshot.version,
      status: "completed",
      startedAt: request.runTimestamp,
      completedAt: request.runTimestamp,
      engineVersion: ENGINE_VERSION,
    },
    scenario: { ...request.scenario },
    scenarioVersion: request.scenario.version,
    snapshot,
    confirmedFactorPaths: request.factorPaths.map((path) => ({ ...path })),
    results,
    monthlyPortfolio,
    attribution: aggregateAttribution(bridges),
    migrations,
  };
}

export function productNiiContributions(output: ScenarioRunOutput) {
  return output.snapshot.products.map((product) => {
    const rows = output.results.filter((row) => row.productId === product.id);
    const baseline = sumMoney(rows.map((row) => row.baselineNii));
    const scenario = sumMoney(rows.map((row) => row.niiContribution));
    return {
      productId: product.id,
      name: product.name,
      baseline,
      scenario,
      change: quantizeMoney(scenario - baseline),
    };
  }).sort((left, right) => left.change - right.change);
}
