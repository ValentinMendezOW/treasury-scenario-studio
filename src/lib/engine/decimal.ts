import type { DecimalRate, MoneyAmount } from "../domain";

/** Nine decimal places is sub-basis-point precision while remaining JSON-safe. */
export const RATE_SCALE = 1_000_000_000;
export const MONEY_SCALE = 100;
export const BASIS_POINTS_PER_UNIT = 10_000;

function finite(value: number, name: string): number {
  if (!Number.isFinite(value)) throw new RangeError(`${name} must be finite`);
  return value;
}

function roundHalfAwayFromZero(value: number): number {
  const magnitude = Math.abs(value);
  // Correct the tiny binary representation drift around exact decimal halves.
  const adjusted = magnitude + Number.EPSILON * Math.max(1, magnitude) * 2;
  return (value < 0 ? -1 : 1) * Math.round(adjusted);
}

export function quantizeRate(value: number): DecimalRate {
  return roundHalfAwayFromZero(finite(value, "rate") * RATE_SCALE) / RATE_SCALE;
}

export function basisPointsToRate(basisPoints: number): DecimalRate {
  return quantizeRate(finite(basisPoints, "basis points") / BASIS_POINTS_PER_UNIT);
}

export function rateToBasisPoints(rate: DecimalRate): number {
  return (
    roundHalfAwayFromZero(quantizeRate(rate) * BASIS_POINTS_PER_UNIT * 10_000) /
    10_000
  );
}

export function toRateUnits(rate: DecimalRate): bigint {
  return BigInt(roundHalfAwayFromZero(finite(rate, "rate") * RATE_SCALE));
}

export function fromRateUnits(units: bigint): DecimalRate {
  return Number(units) / RATE_SCALE;
}

export function quantizeMoney(value: number): MoneyAmount {
  return roundHalfAwayFromZero(finite(value, "money") * MONEY_SCALE) / MONEY_SCALE;
}

export function toMinorUnits(value: MoneyAmount): bigint {
  return BigInt(roundHalfAwayFromZero(finite(value, "money") * MONEY_SCALE));
}

export function fromMinorUnits(value: bigint): MoneyAmount {
  return Number(value) / MONEY_SCALE;
}

/** Integer division rounded half away from zero. */
export function divideRounded(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) throw new RangeError("denominator must not be zero");
  const sign = (numerator < 0n) !== (denominator < 0n) ? -1n : 1n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  return sign * ((n + d / 2n) / d);
}

export function sumMoney(values: readonly MoneyAmount[]): MoneyAmount {
  return fromMinorUnits(values.reduce((total, value) => total + toMinorUnits(value), 0n));
}
