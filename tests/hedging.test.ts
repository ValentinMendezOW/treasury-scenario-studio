import { describe, expect, it } from "vitest";
import { hedgeAnnualNii, hedgePresentValue, valueBankingBook, type HedgePosition } from "../src/lib/engine";
import { baselineHedgePositions, buildHedgeModelAssumptions, buildSnapshot, optimizeBalanceSheet } from "../src/lib/studio-model";

const scenarioIds = ["rapid-easing", "higher-for-longer", "deposit-pressure"];

describe("deterministic hedge cashflows and value", () => {
  it("values an at-par swap at zero and gives pay-fixed the opposite earnings and value sign to receive-fixed", () => {
    const payer: HedgePosition = { bucket: "medium", label: "Test", maturityMonths: 36, direction: "pay-fixed", notional: 2_000_000, fixedRate: 0.05 };
    const receiver: HedgePosition = { ...payer, direction: "receive-fixed" };
    expect(hedgePresentValue([payer], 0.05)).toBe(0);
    expect(hedgeAnnualNii([payer], Array(12).fill(0.05))).toBe(0);
    for (const rate of [0.04, 0.06]) {
      expect(hedgePresentValue([payer], rate)).toBe(-hedgePresentValue([receiver], rate));
      expect(hedgeAnnualNii([payer], Array(12).fill(rate))).toBe(-hedgeAnnualNii([receiver], Array(12).fill(rate)));
    }
    expect(hedgePresentValue([payer], 0.06)).toBeGreaterThan(0);
    expect(hedgeAnnualNii([receiver], Array(12).fill(0.04))).toBeGreaterThan(0);
    expect(() => hedgePresentValue([{ ...payer, notional: -1 }], 0.05)).toThrow("non-negative");
  });

  it("discounts fixed contractual coupons and terminal principal, while immediate floating reset remains at par", () => {
    const snapshot = buildSnapshot();
    const assumptions = buildHedgeModelAssumptions(snapshot);
    const fixedProduct = snapshot.products.find((product) => product.id === "mortgages-fixed")!;
    const fixed = { ...snapshot, products: [{ ...fixedProduct, currentBalance: 1_000_000, baseClientRate: 0.05 }] };
    const fixedProfile = [{ ...assumptions.productProfiles.find((profile) => profile.productId === fixedProduct.id)!, maturityMonths: 12, monthlyRunoffRate: 0 }];
    const discounted = valueBankingBook({ snapshot: fixed, profiles: fixedProfile, discountRate: 0.06 });
    const expected = Array.from({ length: 12 }, (_, index) => (1_000_000 * 0.05 / 12 + (index === 11 ? 1_000_000 : 0)) / (1 + 0.06 / 12) ** (index + 1)).reduce((sum, value) => sum + value, 0);
    expect(discounted.assetPresentValue).toBeCloseTo(expected, 2);
    expect(discounted.assetPresentValue).toBeLessThan(1_000_000);
    const floatingProduct = snapshot.products.find((product) => product.id === "commercial-ci")!;
    const floating = {
      ...snapshot,
      products: [{ ...floatingProduct, currentBalance: 1_000_000, baseClientRate: assumptions.discountBaseRate }],
      rateSensitivities: snapshot.rateSensitivities.map((rate) => rate.productId === floatingProduct.id ? { ...rate, fixedMargin: 0 } : rate),
    };
    const floatingProfile = [{ ...assumptions.productProfiles.find((profile) => profile.productId === floatingProduct.id)!, maturityMonths: 36, monthlyRunoffRate: 0 }];
    const floatingValue = valueBankingBook({ snapshot: floating, profiles: floatingProfile, discountRate: 0.06, factorValues: { sofr: 0.06 } });
    expect(floatingValue.assetPresentValue).toBe(1_000_000);
  });

  it("does not exchange swap notional and stops earnings settlements at maturity", () => {
    const short: HedgePosition = { bucket: "short", label: "Two months", maturityMonths: 2, direction: "pay-fixed", notional: 1_200_000, fixedRate: 0.05 };
    expect(hedgeAnnualNii([short], Array(12).fill(0.06))).toBe(2_000);
    const expected = 1_000 / 1.005 + 1_000 / 1.005 ** 2;
    expect(hedgePresentValue([short], 0.06)).toBeCloseTo(expected, 2);
  });
});

describe("hedge strategy optimizer", () => {
  it("maximizes robust annual earnings subject to the disclosed EVE loss limit and preserves the book", () => {
    const snapshot = buildSnapshot();
    const before = JSON.stringify(snapshot);
    const input = { snapshot, scenarioIds, target: "earnings" as const, maxEveLossPercent: 10 };
    const result = optimizeBalanceSheet(input);
    expect(result).toEqual(optimizeBalanceSheet(input));
    expect(JSON.stringify(snapshot)).toBe(before);
    expect(result.status).toBe("feasible");
    expect(result.proposedMetrics.worstAnnualNii).toBeGreaterThanOrEqual(result.baselineMetrics.worstAnnualNii);
    expect(result.proposedMetrics.eveLossPercent).toBeLessThanOrEqual(10);
    expect(result.assumptions.tier1Capital).toBe(1_250_000_000);
    expect(result.searchedCandidates).toBe(125);
    expect(result.recommendation.changes.length).toBeGreaterThan(0);
    expect(result.proposedPositions.reduce((sum, position) => sum + position.notional, 0)).toBeLessThanOrEqual(result.constraints.maxHedgeNotional);
    expect(result.scenarioResults).toHaveLength(3);
    expect(result.baselineBucketExposures).toHaveLength(3);
    expect(result.baselineBucketExposures.reduce((sum, bucket) => sum + bucket.netPresentValue, 0)).toBeCloseTo(result.baselineMetrics.baseEve, 2);
    expect(result.proposedBucketExposures.reduce((sum, bucket) => sum + bucket.netPresentValue, 0)).toBeCloseTo(result.proposedMetrics.baseEve, 2);
    expect(result.proposedBucketExposures.every((bucket) => Number.isFinite(bucket.valueChangeForOneBpRise))).toBe(true);
    for (const row of result.scenarioResults) {
      expect(row.proposedAnnualNii - row.baselineAnnualNii).toBeCloseTo(row.niiChange, 2);
      expect(row.proposedEveLossPercent).toBeCloseTo(Math.max(0, -row.proposedEveChange) / result.assumptions.tier1Capital * 100, 10);
    }
  });

  it("reduces worst adverse EVE loss with an annual earnings floor", () => {
    const result = optimizeBalanceSheet({ snapshot: buildSnapshot(), scenarioIds, target: "value" });
    expect(result.status).toBe("feasible");
    expect(result.constraints.minAnnualNii).toBe(result.baselineMetrics.worstAnnualNii);
    expect(result.proposedMetrics.worstAnnualNii).toBeGreaterThanOrEqual(result.constraints.minAnnualNii);
    expect(result.proposedMetrics.worstEveLoss).toBeLessThan(result.baselineMetrics.worstEveLoss);
    expect(result.baselinePositions).toEqual(baselineHedgePositions(result.assumptions));
    expect(result.recommendation.title).toContain("Rebalance");
  });

  it("reports infeasibility without presenting an unpermitted hedge as a recommendation", () => {
    const earnings = optimizeBalanceSheet({ snapshot: buildSnapshot(), scenarioIds, target: "earnings", maxEveLossPercent: 0 });
    const value = optimizeBalanceSheet({ snapshot: buildSnapshot(), scenarioIds, target: "value", minAnnualNii: 1_000_000_000 });
    for (const result of [earnings, value]) {
      expect(result.status).toBe("infeasible");
      expect(result.feasibleCandidates).toBe(0);
      expect(result.recommendation.changes).toEqual([]);
      expect(result.recommendation.id).toBe("infeasible");
      expect(result.proposedPositions).toEqual(result.baselinePositions);
    }
  });

  it("validates constraint inputs and scenario coverage", () => {
    const input = { snapshot: buildSnapshot(), scenarioIds, target: "earnings" as const };
    expect(() => optimizeBalanceSheet({ ...input, maxEveLossPercent: -1 })).toThrow("tolerance");
    expect(() => optimizeBalanceSheet({ ...input, minAnnualNii: NaN })).toThrow("floor");
    expect(() => optimizeBalanceSheet({ ...input, maxHedgeNotional: 3_000_000_000 })).toThrow("notional");
    expect(() => optimizeBalanceSheet({ ...input, scenarioIds: [scenarioIds[0]!] })).toThrow("two scenarios");
    expect(() => optimizeBalanceSheet({ ...input, scenarioIds: [scenarioIds[0]!, "unknown"] })).toThrow("unknown optimization scenario");
  });
});
