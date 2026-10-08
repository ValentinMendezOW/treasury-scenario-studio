import type { AssumptionSnapshot } from "../domain";
import { quantizeMoney, sumMoney } from "./decimal";
import { calculateTargetClientRate, nextLaggedValue } from "./rate";

export type HedgeBucket = "short" | "medium" | "long";
export type HedgeDirection = "pay-fixed" | "receive-fixed";

export interface HedgePosition {
  bucket: HedgeBucket;
  label: string;
  maturityMonths: number;
  direction: HedgeDirection;
  notional: number;
  fixedRate: number;
}

export interface EveProductProfile {
  productId: string;
  productName: string;
  maturityMonths: number;
  monthlyRunoffRate: number;
  couponBehavior: "fixed" | "floating" | "administered";
  bucket: HedgeBucket;
}

export interface BankingBookValue {
  assetPresentValue: number;
  liabilityPresentValue: number;
  economicValue: number;
  products: Array<{ productId: string; presentValue: number; side: "asset" | "liability" }>;
}

export interface HedgeBucketExposure {
  bucket: HedgeBucket;
  assetPresentValue: number;
  liabilityPresentValue: number;
  hedgePresentValue: number;
  netPresentValue: number;
  valueChangeForOneBpRise: number;
}

function validatePosition(position: HedgePosition) {
  if (!Number.isFinite(position.notional) || position.notional < 0) throw new RangeError("hedge notional must be non-negative");
  if (!Number.isInteger(position.maturityMonths) || position.maturityMonths < 1) throw new RangeError("hedge maturity must be a positive number of months");
  if (!Number.isFinite(position.fixedRate)) throw new RangeError("hedge fixed rate must be finite");
  if (position.direction !== "pay-fixed" && position.direction !== "receive-fixed") throw new RangeError("unknown hedge direction");
}

/** Monthly net swap coupon, with no notional exchange. Positive = income. */
export function hedgeAnnualNii(positions: readonly HedgePosition[], floatingRates: readonly number[]): number {
  return sumMoney(positions.flatMap((position) => {
    validatePosition(position);
    const sign = position.direction === "pay-fixed" ? 1 : -1;
    return floatingRates.slice(0, Math.min(12, position.maturityMonths)).map((floatingRate) => {
      if (!Number.isFinite(floatingRate)) throw new RangeError("floating rate must be finite");
      return quantizeMoney(sign * position.notional * (floatingRate - position.fixedRate) / 12);
    });
  }));
}

/** Flat monthly-compounded curve; floating coupons reset to that curve. */
export function hedgePresentValue(positions: readonly HedgePosition[], discountRate: number): number {
  if (!Number.isFinite(discountRate) || discountRate <= -12) throw new RangeError("invalid discount rate");
  return sumMoney(positions.map((position) => {
    validatePosition(position);
    const sign = position.direction === "pay-fixed" ? 1 : -1;
    let presentValue = 0;
    for (let month = 1; month <= position.maturityMonths; month += 1) {
      const netCoupon = sign * position.notional * (discountRate - position.fixedRate) / 12;
      presentValue += netCoupon / (1 + discountRate / 12) ** month;
    }
    return quantizeMoney(presentValue);
  }));
}

/**
 * Run-off EVE of the starting book: coupon + principal amortization, then a
 * terminal principal repayment. No new business, deposit migration, or volume
 * growth enters these cashflows. Equity capital is excluded from cashflows.
 */
export function valueBankingBook(input: {
  snapshot: AssumptionSnapshot;
  profiles: readonly EveProductProfile[];
  discountRate: number;
  factorValues?: Readonly<Record<string, number>>;
}): BankingBookValue {
  if (!Number.isFinite(input.discountRate) || input.discountRate <= -12) throw new RangeError("invalid discount rate");
  const factors = new Map(input.snapshot.riskFactors.map((factor) => [factor.id, factor.baseValue]));
  const value = (id: string) => input.factorValues?.[id] ?? factors.get(id);
  const profiles = new Map(input.profiles.map((profile) => [profile.productId, profile]));
  const sensitivities = new Map(input.snapshot.rateSensitivities.map((sensitivity) => [sensitivity.productId, sensitivity]));
  const products = input.snapshot.products.map((product) => {
    const profile = profiles.get(product.id);
    if (!profile) throw new RangeError(`missing EVE cashflow profile: ${product.id}`);
    if (!Number.isInteger(profile.maturityMonths) || profile.maturityMonths < 1) throw new RangeError("EVE maturity must be a positive number of months");
    if (!Number.isFinite(profile.monthlyRunoffRate) || profile.monthlyRunoffRate < 0 || profile.monthlyRunoffRate > 1) throw new RangeError("EVE runoff must be between zero and one");
    if (!Number.isFinite(product.currentBalance) || product.currentBalance < 0) throw new RangeError("invalid EVE balance");
    const sensitivity = sensitivities.get(product.id);
    let targetCoupon = product.baseClientRate;
    if (profile.couponBehavior !== "fixed" && sensitivity) {
      const betaMultiplier = value(`${product.id}-beta-multiplier`) ?? 1;
      const baseBetaMultiplier = factors.get(`${product.id}-beta-multiplier`) ?? 1;
      const referenceId = sensitivity.competitorFactorId && betaMultiplier !== baseBetaMultiplier
        ? sensitivity.competitorFactorId : product.referenceRateId;
      const baseReference = factors.get(referenceId);
      const scenarioReference = value(referenceId);
      if (baseReference === undefined || scenarioReference === undefined) throw new RangeError(`missing EVE pricing factor: ${referenceId}`);
      targetCoupon = calculateTargetClientRate({
        product,
        sensitivity: {
          ...sensitivity,
          betaLow: sensitivity.betaLow * betaMultiplier,
          betaMid: sensitivity.betaMid * betaMultiplier,
          betaHigh: sensitivity.betaHigh * betaMultiplier,
        },
        baseReferenceRate: baseReference,
        scenarioReferenceRate: scenarioReference,
        competitorRate: sensitivity.competitorFactorId ? value(sensitivity.competitorFactorId) : undefined,
        baseCompetitorRate: sensitivity.competitorFactorId ? factors.get(sensitivity.competitorFactorId) : undefined,
      });
    }
    let balance = product.currentBalance;
    let coupon = product.baseClientRate;
    let presentValue = 0;
    for (let month = 1; month <= profile.maturityMonths; month += 1) {
      coupon = nextLaggedValue(coupon, targetCoupon, sensitivity?.lagMonths ?? 0);
      const principal = month === profile.maturityMonths ? balance : balance * profile.monthlyRunoffRate;
      const cashflow = balance * coupon / 12 + principal;
      presentValue += cashflow / (1 + input.discountRate / 12) ** month;
      balance -= principal;
    }
    return { productId: product.id, presentValue: quantizeMoney(presentValue), side: product.assetLiabilityType };
  });
  const assetPresentValue = sumMoney(products.filter((product) => product.side === "asset").map((product) => product.presentValue));
  const liabilityPresentValue = sumMoney(products.filter((product) => product.side === "liability").map((product) => product.presentValue));
  return { assetPresentValue, liabilityPresentValue, economicValue: quantizeMoney(assetPresentValue - liabilityPresentValue), products };
}

/** Bucket-level value and an explicitly repriced +1bp parallel sensitivity. */
export function hedgeBucketExposures(input: {
  snapshot: AssumptionSnapshot;
  profiles: readonly EveProductProfile[];
  positions: readonly HedgePosition[];
  discountRate: number;
}): HedgeBucketExposure[] {
  const base = valueBankingBook(input);
  const bumpedFactors = Object.fromEntries(input.snapshot.riskFactors.map((factor) => [factor.id, factor.baseValue + (factor.unit === "%" ? 0.0001 : 0)]));
  const bumped = valueBankingBook({ ...input, discountRate: input.discountRate + 0.0001, factorValues: bumpedFactors });
  return (["short", "medium", "long"] as const).map((bucket) => {
    const productIds = new Set(input.profiles.filter((profile) => profile.bucket === bucket).map((profile) => profile.productId));
    const productValues = base.products.filter((product) => productIds.has(product.productId));
    const assetPresentValue = sumMoney(productValues.filter((product) => product.side === "asset").map((product) => product.presentValue));
    const liabilityPresentValue = sumMoney(productValues.filter((product) => product.side === "liability").map((product) => product.presentValue));
    const positions = input.positions.filter((position) => position.bucket === bucket);
    const swapValue = hedgePresentValue(positions, input.discountRate);
    const netPresentValue = quantizeMoney(assetPresentValue - liabilityPresentValue + swapValue);
    const bumpedNetValue = sumMoney(bumped.products.filter((product) => productIds.has(product.productId)).map((product) => (product.side === "asset" ? 1 : -1) * product.presentValue));
    return {
      bucket, assetPresentValue, liabilityPresentValue,
      hedgePresentValue: swapValue, netPresentValue,
      valueChangeForOneBpRise: quantizeMoney(bumpedNetValue + hedgePresentValue(positions, input.discountRate + 0.0001) - netPresentValue),
    };
  });
}
