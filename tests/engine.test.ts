import { describe, expect, it } from "vitest";
import type {
  AssumptionSnapshot,
  Product,
  RateSensitivity,
  Scenario,
  ScenarioFactorPath,
} from "../src/lib/domain";
import {
  applyFungibleMigrations,
  applyRateBounds,
  attributionReconciles,
  backtestRateResponse,
  backtestVolumeResponse,
  basisPointsToRate,
  boundedVolumeMultiplier,
  calculateBacktestMetrics,
  calculateNiiAttribution,
  calculateProductMonth,
  calculateTargetClientRate,
  createAssumptionSnapshot,
  integratePiecewiseBeta,
  laggedConvergence,
  rateToBasisPoints,
  quantizeMoney,
  productNiiContributions,
  reconcilePortfolioNii,
  runScenario,
  sumMoney,
} from "../src/lib/engine";
import { buildSnapshot, calculateStudioRun, optimizeBalanceSheet, scenarioVariantFromName, severeComparisonFromRun } from "../src/lib/studio-model";

const curve = {
  lowerInflectionRate: 0.02,
  upperInflectionRate: 0.04,
  betaLow: 0.1,
  betaMid: 0.5,
  betaHigh: 0.9,
};

const product: Product = {
  id: "savings",
  name: "Synthetic savings",
  segment: "Retail",
  productType: "Savings",
  assetLiabilityType: "liability",
  currency: "USD",
  businessOwner: "Synthetic owner",
  currentBalance: 1_000_000,
  baseClientRate: 0.02,
  referenceRateId: "policy",
  rateType: "administered",
  active: true,
};

const rateSensitivity: RateSensitivity = {
  productId: product.id,
  pricingMechanic: "administered",
  sensitiveComponent: "full-client-rate",
  ...curve,
  rateFloor: 0.005,
  rateCap: 0.04,
  lagMonths: 2,
  priceSetter: "bank",
};

describe("decimal rate boundaries", () => {
  it("round-trips basis points explicitly", () => {
    expect(basisPointsToRate(150)).toBe(0.015);
    expect(rateToBasisPoints(0.015)).toBe(150);
    expect(quantizeMoney(1.005)).toBe(1.01);
    expect(quantizeMoney(-1.005)).toBe(-1.01);
  });
});

describe("piecewise rate response", () => {
  it("is continuous at both inflection points", () => {
    const epsilon = 0.0000001;
    const atLower = integratePiecewiseBeta(0.01, 0.02, curve);
    const belowLower = integratePiecewiseBeta(0.01, 0.02 - epsilon, curve);
    const aboveLower = integratePiecewiseBeta(0.01, 0.02 + epsilon, curve);
    const atUpper = integratePiecewiseBeta(0.01, 0.04, curve);
    const belowUpper = integratePiecewiseBeta(0.01, 0.04 - epsilon, curve);
    const aboveUpper = integratePiecewiseBeta(0.01, 0.04 + epsilon, curve);

    expect(Math.abs(atLower - belowLower)).toBeLessThan(0.000001);
    expect(Math.abs(aboveLower - atLower)).toBeLessThan(0.000001);
    expect(Math.abs(atUpper - belowUpper)).toBeLessThan(0.000001);
    expect(Math.abs(aboveUpper - atUpper)).toBeLessThan(0.000001);
  });

  it("integrates movement across both inflection points", () => {
    // 100 bp * 0.1 + 200 bp * 0.5 + 200 bp * 0.9 = 290 bp.
    expect(integratePiecewiseBeta(0.01, 0.06, curve)).toBe(0.029);
    expect(integratePiecewiseBeta(0.06, 0.01, curve)).toBe(-0.029);
  });

  it("handles positive and negative shocks within a region", () => {
    expect(integratePiecewiseBeta(0.03, 0.035, curve)).toBe(0.0025);
    expect(integratePiecewiseBeta(0.03, 0.025, curve)).toBe(-0.0025);
  });

  it("applies contractual caps and floors after pricing logic", () => {
    expect(applyRateBounds(-0.01, 0.005, 0.04)).toBe(0.005);
    expect(applyRateBounds(0.08, 0.005, 0.04)).toBe(0.04);
    expect(
      calculateTargetClientRate({
        product,
        sensitivity: rateSensitivity,
        baseReferenceRate: 0.03,
        scenarioReferenceRate: 0.09,
      }),
    ).toBe(0.04);
  });

  it("honors FTP-only and floating fixed-margin pricing mechanics", () => {
    expect(
      calculateTargetClientRate({
        product,
        sensitivity: { ...rateSensitivity, sensitiveComponent: "ftp-only" },
        baseReferenceRate: 0.03,
        scenarioReferenceRate: 0.06,
      }),
    ).toBe(product.baseClientRate);
    expect(
      calculateTargetClientRate({
        product: { ...product, rateType: "floating" },
        sensitivity: {
          ...rateSensitivity,
          pricingMechanic: "floating-fixed-margin",
          fixedMargin: 0.01,
        },
        baseReferenceRate: 0.03,
        scenarioReferenceRate: 0.025,
      }),
    ).toBe(0.035);
  });
});

describe("lag and volume behavior", () => {
  it("reprices immediately at zero lag and converges progressively otherwise", () => {
    expect(laggedConvergence(0.04, [0.06, 0.06], 0)).toEqual([0.06, 0.06]);
    expect(laggedConvergence(0.04, [0.06, 0.06], 2)).toEqual([0.05, 0.055]);
  });

  it("keeps tanh volume response inside its configured bounds", () => {
    const common = {
      elasticity: 200,
      direction: "positive" as const,
      lowerBoundMultiplier: 0.8,
      upperBoundMultiplier: 1.25,
    };
    const neutral = boundedVolumeMultiplier({
      ...common,
      offeredRate: 0.04,
      comparisonRate: 0.04,
    });
    const high = boundedVolumeMultiplier({
      ...common,
      offeredRate: 1,
      comparisonRate: 0,
    });
    const low = boundedVolumeMultiplier({
      ...common,
      offeredRate: 0,
      comparisonRate: 1,
    });
    expect(neutral).toBe(1);
    expect(high).toBeLessThanOrEqual(1.25);
    expect(high).toBeGreaterThan(1);
    expect(low).toBeGreaterThanOrEqual(0.8);
    expect(low).toBeLessThan(1);
  });

  it("conserves fungible migrations exactly", () => {
    const result = applyFungibleMigrations(
      { demand: 100, savings: 50, term: 25 },
      [{ fromProductId: "demand", toProductId: "savings", amount: 30 }],
    );
    expect(result.balances).toEqual({ demand: 70, savings: 80, term: 25 });
    expect(Object.values(result.balances).reduce((sum, value) => sum + value, 0)).toBe(175);
    expect(result.flows[0]?.amount).toBe(30);
  });
});

describe("monthly NII and attribution", () => {
  it("uses positive asset and negative liability NII signs", () => {
    const asset = calculateProductMonth(1_200, 1_200, 0.12, "asset");
    const liability = calculateProductMonth(1_200, 1_200, 0.12, "liability");
    expect(asset.interestAmount).toBe(12);
    expect(asset.niiContribution).toBe(12);
    expect(liability.interestAmount).toBe(12);
    expect(liability.niiContribution).toBe(-12);
  });

  it("reconciles portfolio NII to the sum of products", () => {
    expect(reconcilePortfolioNii([12.34, -4.11, 2.01])).toBe(10.24);
  });

  it("reconciles baseline, price, volume, and interaction to scenario NII", () => {
    const bridge = calculateNiiAttribution(1_000, 0.03, 1_100, 0.04, "asset");
    expect(attributionReconciles(bridge)).toBe(true);
    expect(
      bridge.baselineNii +
        bridge.priceEffect +
        bridge.volumeEffect +
        bridge.interactionEffect,
    ).toBeCloseTo(bridge.scenarioNii, 8);
  });
});

describe("versioned scenario runs", () => {
  const scenario: Scenario = {
    id: "easing",
    name: "Easing",
    narrative: "Policy rate falls.",
    horizonMonths: 2,
    status: "confirmed",
    createdAt: "2026-09-25T00:00:00.000Z",
    version: 3,
  };
  const factorPaths: ScenarioFactorPath[] = [0.025, 0.02].map((value, index) => ({
    scenarioId: scenario.id,
    riskFactorId: "policy",
    month: index + 1,
    value,
    unit: "decimal-rate",
    sourceSentence: "Policy rate falls.",
    confidence: 1,
    userConfirmed: true,
  }));

  it("keeps historical results reproducible after current assumptions change", () => {
    const editableSensitivity = { ...rateSensitivity };
    const source: AssumptionSnapshot = {
      version: "assumptions-v7",
      capturedAt: "2026-09-25T00:00:00.000Z",
      products: [{ ...product }],
      productAssumptions: [],
      rateSensitivities: [editableSensitivity],
      volumeSensitivities: [],
      riskFactors: [
        { id: "policy", name: "Policy", unit: "decimal-rate", category: "rate", baseValue: 0.03 },
      ],
    };
    const snapshot = createAssumptionSnapshot(source);
    const first = runScenario({
      runId: "run-1",
      runTimestamp: "2026-09-25T01:00:00.000Z",
      scenario,
      factorPaths,
      snapshot,
    });
    editableSensitivity.betaMid = 0.99;
    source.products[0]!.baseClientRate = 0.039;
    const replay = runScenario({
      runId: "run-2",
      runTimestamp: "2026-09-26T01:00:00.000Z",
      scenario,
      factorPaths,
      snapshot,
    });

    expect(replay.results.map((result) => ({ ...result, runId: "stable" }))).toEqual(
      first.results.map((result) => ({ ...result, runId: "stable" })),
    );
    expect(replay.attribution).toEqual(first.attribution);
    expect(replay.run.assumptionSnapshotVersion).toBe("assumptions-v7");
    expect(replay.scenarioVersion).toBe(3);
  });
});

describe("studio model inputs and run metadata", () => {
  it("maps the documented monthly runoff rates into the calculation snapshot", () => {
    const snapshot = buildSnapshot();
    expect(Object.fromEntries(snapshot.products.map((item) => [item.id, item.monthlyRunoffRate]))).toEqual({
      "retail-nib-dda": 0.012,
      "retail-savings": 0,
      "retail-term": 0.0238,
      "mortgages-fixed": 0.0055,
      "heloc-floating": 0.01,
      "commercial-ci": 0.007,
    });
  });

  it("carries every reviewed numeric override into sensitivities and assumption evidence", () => {
    const snapshot = calculateStudioRun("rapid-easing", "central", {}, {
      parameterOverrides: {
        "retail-savings": {
          betaMid: 0.63,
          repricingLagMonths: 4,
          rateFloor: 0.0025,
          volumeElasticity: 3.2,
        },
      },
    }).snapshot;
    const rate = snapshot.rateSensitivities.find((item) => item.productId === "retail-savings");
    const volume = snapshot.volumeSensitivities.find((item) => item.productId === "retail-savings");
    const assumptionsByType = Object.fromEntries(
      snapshot.productAssumptions
        .filter((item) => item.productId === "retail-savings")
        .map((item) => [item.assumptionType, item.numericValue]),
    );

    expect(rate).toMatchObject({ betaMid: 0.63, lagMonths: 4, rateFloor: 0.0025 });
    expect(volume?.elasticity).toBe(70.4);
    expect(assumptionsByType).toMatchObject({
      "Middle beta": 0.63,
      "Repricing lag": 4,
      "Rate floor": 0.0025,
      "Volume elasticity": 3.2,
    });
    expect(snapshot.version).not.toBe("AS-3.2");
  });

  it("uses valid timestamps and can reuse the selected snapshot for a comparison", () => {
    const selected = calculateStudioRun("rapid-easing", "central", {}, 1);
    const comparison = calculateStudioRun("rapid-easing", "severe", {}, {
      runSequence: 99,
      snapshot: selected.snapshot,
    });

    expect(Number.isNaN(Date.parse(comparison.run.startedAt))).toBe(false);
    expect(comparison.run.startedAt).toBe("2026-09-26T15:38:00.000Z");
    expect(comparison.run.assumptionSnapshotVersion).toBe(selected.run.assumptionSnapshotVersion);
    expect(comparison.snapshot).toEqual(selected.snapshot);
    expect(comparison.scenarioVersion).toBe(selected.scenarioVersion);
    expect(comparison.scenarioVersion).toBe(1);
    expect(buildSnapshot({ "retail-savings": 0.55 }).version).toBe(buildSnapshot().version);
  });

  it("derives a severe comparison from the selected run paths, horizon, and snapshot", () => {
    const selected = calculateStudioRun("higher-for-longer", "mild", {}, { runSequence: 7, horizonMonths: 6 });
    const severe = severeComparisonFromRun(selected);
    const expected = calculateStudioRun("higher-for-longer", "severe", {}, { runSequence: 8, horizonMonths: 6, snapshot: selected.snapshot });

    expect(severe.scenario.horizonMonths).toBe(6);
    expect(severe.snapshot).toEqual(selected.snapshot);
    severe.confirmedFactorPaths.forEach((path, index) => {
      expect(path.value).toBeCloseTo(expected.confirmedFactorPaths[index]!.value, 12);
    });
    expect(severe.results.map((row) => row.niiContribution)).toEqual(expected.results.map((row) => row.niiContribution));
    expect(scenarioVariantFromName("Severe recession · Central")).toBe("central");
  });
});

describe("seeded scenario behavior", () => {
  it("optimizes a constrained same-side balance shift across multiple scenarios without mutating the snapshot", () => {
    const snapshot = buildSnapshot();
    const balancesBefore = snapshot.products.map((product) => product.currentBalance);
    const result = optimizeBalanceSheet({
      snapshot,
      scenarioIds: ["rapid-easing", "higher-for-longer", "deposit-pressure"],
      target: "worst-case-annual-nii",
      reallocationShare: 0.05,
    });

    expect(result.scenarioResults).toHaveLength(3);
    expect(result.optimizedScore).toBeGreaterThanOrEqual(result.baselineScore);
    expect(snapshot.products.map((product) => product.currentBalance)).toEqual(balancesBefore);
    if (result.fromProductId && result.toProductId) {
      const from = snapshot.products.find((product) => product.id === result.fromProductId);
      const to = snapshot.products.find((product) => product.id === result.toProductId);
      expect(from?.assetLiabilityType).toBe(to?.assetLiabilityType);
      expect(result.transferAmount).toBeGreaterThan(0);
    }
  });

  it("uses the prepayment-index path for mortgage runoff and non-zero floating-loan volume signals", () => {
    const rapid = calculateStudioRun("rapid-easing", "central", {}, 1);
    const flatPrepayment = calculateStudioRun("rapid-easing", "central", {}, {
      runSequence: 2,
      pathOverrides: { "prepayment-index": Array(12).fill(0.85) as number[] },
    });
    const mortgage = rapid.results.filter((item) => item.productId === "mortgages-fixed");
    const flatMortgage = flatPrepayment.results.filter((item) => item.productId === "mortgages-fixed");

    expect(mortgage.at(-1)?.balance).toBeLessThan(flatMortgage.at(-1)?.balance ?? 0);
    expect(mortgage.at(-1)?.volumeChange).toBeLessThan(0);
    for (const productId of ["heloc-floating", "commercial-ci"]) {
      expect(
        rapid.results
          .filter((item) => item.productId === productId)
          .some((item) => item.volumeChange !== 0),
      ).toBe(true);
    }
  });

  it("applies the stated savings and term beta uplifts under competitive deposit pressure", () => {
    const pressure = calculateStudioRun("deposit-pressure", "central", {}, 3);
    const noUplift = calculateStudioRun("deposit-pressure", "central", {}, {
      runSequence: 4,
      pathOverrides: {
        "retail-savings-beta-multiplier": Array(12).fill(1) as number[],
        "retail-term-beta-multiplier": Array(12).fill(1) as number[],
      },
    });

    for (const productId of ["retail-savings", "retail-term"]) {
      const withUplift = pressure.results.filter((item) => item.productId === productId);
      const withoutUplift = noUplift.results.filter((item) => item.productId === productId);
      expect(withUplift.at(-1)?.clientRate).toBeGreaterThan(withoutUplift.at(-1)?.clientRate ?? 0);
      expect(sumMoney(withUplift.map((item) => item.niiContribution))).toBeLessThan(
        sumMoney(withoutUplift.map((item) => item.niiContribution)),
      );
    }
  });

  it("reconciles product NII and attribution monthly and in aggregate for every seeded scenario", () => {
    for (const scenarioId of ["rapid-easing", "higher-for-longer", "deposit-pressure"]) {
      const output = calculateStudioRun(scenarioId, "central");
      for (const portfolioMonth of output.monthlyPortfolio) {
        const rows = output.results.filter((item) => item.month === portfolioMonth.month);
        const monthlyBridge = {
          baselineNii: sumMoney(rows.map((item) => item.baselineNii)),
          priceEffect: sumMoney(rows.map((item) => item.priceEffect)),
          volumeEffect: sumMoney(rows.map((item) => item.volumeEffect)),
          interactionEffect: sumMoney(rows.map((item) => item.interactionEffect)),
          scenarioNii: sumMoney(rows.map((item) => item.niiContribution)),
        };
        expect(portfolioMonth.baselineNii).toBe(monthlyBridge.baselineNii);
        expect(portfolioMonth.scenarioNii).toBe(monthlyBridge.scenarioNii);
        expect(attributionReconciles(monthlyBridge)).toBe(true);
      }

      expect(output.attribution).toEqual({
        baselineNii: sumMoney(output.results.map((item) => item.baselineNii)),
        priceEffect: sumMoney(output.results.map((item) => item.priceEffect)),
        volumeEffect: sumMoney(output.results.map((item) => item.volumeEffect)),
        interactionEffect: sumMoney(output.results.map((item) => item.interactionEffect)),
        scenarioNii: sumMoney(output.results.map((item) => item.niiContribution)),
      });
      expect(attributionReconciles(output.attribution)).toBe(true);

      const contributions = productNiiContributions(output);
      expect(contributions.map((item) => item.productId).sort()).toEqual(
        output.snapshot.products.map((item) => item.id).sort(),
      );
      expect(sumMoney(contributions.map((item) => item.baseline))).toBe(output.attribution.baselineNii);
      expect(sumMoney(contributions.map((item) => item.scenario))).toBe(output.attribution.scenarioNii);
      expect(sumMoney(contributions.map((item) => item.change))).toBe(
        quantizeMoney(output.attribution.scenarioNii - output.attribution.baselineNii),
      );
    }
  });
});

describe("backtest metrics", () => {
  it("calculates MAE, RMSE, and directional accuracy deterministically", () => {
    const metrics = calculateBacktestMetrics([1, 2, 4], [1, 3, 3]);
    expect(metrics.mae).toBe(0.666666667);
    expect(metrics.rmse).toBe(0.816496581);
    expect(metrics.directionalAccuracy).toBe(0.5);
    expect(metrics.observationCount).toBe(3);
  });

  it("reuses the forward rate and lag functions for historical replay", () => {
    const replay = backtestRateResponse(product, rateSensitivity, [
      { date: "2026-01-01", referenceRate: 0.03, actualClientRate: 0.02 },
      { date: "2026-02-01", referenceRate: 0.04, actualClientRate: 0.0225 },
      { date: "2026-03-01", referenceRate: 0.05, actualClientRate: 0.02825 },
    ]);
    expect(replay.points.map((point) => point.predictedClientRate)).toEqual([
      0.02,
      0.0225,
      0.02825,
    ]);
    expect(replay.metrics.mae).toBe(0);
  });

  it("reuses the bounded volume response and lag functions for historical replay", () => {
    const replay = backtestVolumeResponse(
      1_000,
      {
        productId: "synthetic-volume",
        driverFactorId: "synthetic-driver",
        elasticity: 10,
        direction: "positive",
        lowerBoundMultiplier: 0.8,
        upperBoundMultiplier: 1.2,
        adjustmentLagMonths: 2,
        migrationDestinationProductId: null,
        migrationShare: 0,
      },
      [
        { date: "2026-01-01", offeredRate: 0.04, comparisonRate: 0.04, actualBalance: 1_000 },
        { date: "2026-02-01", offeredRate: 0.06, comparisonRate: 0.04, actualBalance: 1_019.74 },
        { date: "2026-03-01", offeredRate: 0.06, comparisonRate: 0.04, actualBalance: 1_029.61 },
      ],
    );
    expect(replay.points.map((point) => point.predictedBalance)).toEqual([
      1_000,
      1_019.74,
      1_029.61,
    ]);
    expect(replay.metrics).toMatchObject({ mae: 0, rmse: 0, directionalAccuracy: 1 });
  });
});
