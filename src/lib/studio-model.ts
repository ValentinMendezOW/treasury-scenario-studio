import type {
  AssumptionSnapshot, Product, ProductAssumption, RateSensitivity, RiskFactor,
  Scenario, ScenarioFactorPath, ScenarioRunOutput, VolumeSensitivity,
} from "./domain";
import {
  hedgeAnnualNii, hedgeBucketExposures, hedgePresentValue, productNiiContributions, quantizeMoney,
  runScenario, valueBankingBook, type EveProductProfile, type HedgeBucket,
  type HedgeBucketExposure, type HedgeDirection, type HedgePosition,
} from "./engine";
import { assumptions, products, riskFactors, scenarios, type StudioScenario } from "./seeds";

export type ScenarioVariant = "mild" | "central" | "severe";

export function scenarioVariantFromName(name: string): ScenarioVariant {
  const suffix = name.match(/·\s*(Mild|Central|Severe)(?:\s+(?:draft|comparison))?\s*$/i)?.[1]?.toLowerCase();
  return suffix === "mild" || suffix === "severe" ? suffix : "central";
}

export function scenarioVariantMultiplier(variant: ScenarioVariant) {
  return variant === "mild" ? 0.7 : variant === "severe" ? 1.3 : 1;
}

export interface ProductParameterOverride {
  betaMid?: number;
  repricingLagMonths?: number;
  rateFloor?: number;
  volumeElasticity?: number;
}

export type ProductParameterOverrides = Record<string, ProductParameterOverride>;

export interface StudioRunOptions {
  runSequence?: number;
  runId?: string;
  runTimestamp?: string;
  scenarioVersion?: number;
  snapshotVersion?: string;
  /** Reuse an immutable selected snapshot verbatim, e.g. for comparisons. */
  snapshot?: AssumptionSnapshot;
  pathOverrides?: Record<string, number[]>;
  horizonMonths?: number;
  parameterOverrides?: ProductParameterOverrides;
}

export type OptimizationTarget = "earnings" | "value";

export interface HedgeOptimizationMetrics {
  worstAnnualNii: number;
  averageAnnualNii: number;
  worstEveLoss: number;
  eveLossPercent: number;
  baseEve: number;
}

export interface HedgeModelAssumptions {
  modelVersion: string;
  tier1Capital: number;
  discountBaseRate: number;
  discountMethod: string;
  eveShockMethod: string;
  couponMethod: string;
  niiHorizonMonths: number;
  notionalStep: number;
  positionLimit: number;
  maxBucketAdjustment: number;
  productProfiles: EveProductProfile[];
  limitations: string[];
}

export interface BalanceOptimizationResult {
  target: OptimizationTarget;
  status: "feasible" | "infeasible";
  scenarioIds: string[];
  constraints: { maxEveLossPercent: number; minAnnualNii: number; maxHedgeNotional: number };
  baselineMetrics: HedgeOptimizationMetrics;
  proposedMetrics: HedgeOptimizationMetrics;
  recommendation: {
    id: string;
    title: string;
    description: string;
    changes: Array<{
      bucket: HedgeBucket;
      direction: HedgeDirection;
      notionalChange: number;
      proposedNotional: number;
      proposedDirection: HedgeDirection;
    }>;
  };
  baselinePositions: HedgePosition[];
  proposedPositions: HedgePosition[];
  baselineBucketExposures: HedgeBucketExposure[];
  proposedBucketExposures: HedgeBucketExposure[];
  assumptions: HedgeModelAssumptions;
  searchedCandidates: number;
  feasibleCandidates: number;
  scenarioResults: Array<{
    scenarioId: string;
    scenarioName: string;
    baselineAnnualNii: number;
    proposedAnnualNii: number;
    niiChange: number;
    baselineEveChange: number;
    proposedEveChange: number;
    baselineEveLossPercent: number;
    proposedEveLossPercent: number;
  }>;
}

const factorById: Map<string, (typeof riskFactors)[number]> = new Map(riskFactors.map((factor) => [factor.id, factor]));

function toProduct(product: (typeof products)[number]): Product {
  const mortgage = product.id === "mortgages-fixed";
  return {
    id: product.id,
    name: product.name,
    segment: product.segment,
    productType: product.productType,
    assetLiabilityType: product.side,
    currency: "USD",
    businessOwner: product.owner,
    currentBalance: product.balance,
    baseClientRate: product.baseClientRate,
    referenceRateId: product.referenceRateId,
    rateType: mortgage ? "fixed" : product.rateType === "fixed" ? "administered" : product.rateType,
    active: true,
    monthlyRunoffRate: product.monthlyRunoffRate,
  };
}

function effectiveParameters(
  product: (typeof products)[number],
  betaOverrides: Record<string, number>,
  parameterOverrides: ProductParameterOverrides,
) {
  const override = parameterOverrides[product.id];
  const values = {
    betaMid: override?.betaMid ?? betaOverrides[product.id] ?? product.betaMid,
    repricingLagMonths: override?.repricingLagMonths ?? product.lagMonths,
    rateFloor: override?.rateFloor ?? product.floor,
    volumeElasticity: override?.volumeElasticity ?? product.elasticity,
  };
  if (!Number.isFinite(values.betaMid)) throw new RangeError(`invalid middle beta for ${product.id}`);
  if (!Number.isInteger(values.repricingLagMonths) || values.repricingLagMonths < 0) {
    throw new RangeError(`invalid repricing lag for ${product.id}`);
  }
  if (!Number.isFinite(values.rateFloor)) throw new RangeError(`invalid rate floor for ${product.id}`);
  if (!Number.isFinite(values.volumeElasticity)) {
    throw new RangeError(`invalid volume elasticity for ${product.id}`);
  }
  return values;
}

function toRateSensitivity(
  product: (typeof products)[number],
  betaOverrides: Record<string, number>,
  parameterOverrides: ProductParameterOverrides,
): RateSensitivity {
  const floating = product.id === "heloc-floating" || product.id === "commercial-ci";
  const fixed = product.id === "mortgages-fixed";
  const marketLinked = product.id === "retail-term";
  const parameters = effectiveParameters(product, betaOverrides, parameterOverrides);
  return {
    productId: product.id,
    pricingMechanic: fixed ? "fixed" : floating ? "floating-fixed-margin" : marketLinked ? "market-linked" : "administered",
    sensitiveComponent: product.pricingMechanic,
    lowerInflectionRate: product.lowerInflectionRate,
    upperInflectionRate: product.upperInflectionRate,
    betaLow: product.betaLow,
    betaMid: parameters.betaMid,
    betaHigh: product.betaHigh,
    rateFloor: parameters.rateFloor,
    rateCap: product.cap,
    lagMonths: parameters.repricingLagMonths,
    priceSetter: product.priceSetter,
    fixedMargin: floating ? product.baseClientRate - (factorById.get(product.referenceRateId)?.baseValue ?? 0) : undefined,
    commercialMarginBeta: product.pricingMechanic === "ftp-plus-margin" && !floating ? 0.08 : 0,
    competitorFactorId: marketLinked || product.id === "retail-savings" ? "competitor-rate" : undefined,
    marketSpread: marketLinked ? product.baseClientRate - (factorById.get("competitor-rate")?.baseValue ?? 0) : undefined,
  };
}

function toVolumeSensitivity(
  product: (typeof products)[number],
  betaOverrides: Record<string, number>,
  parameterOverrides: ProductParameterOverrides,
): VolumeSensitivity {
  const parameters = effectiveParameters(product, betaOverrides, parameterOverrides);
  return {
    productId: product.id,
    driverFactorId: product.volumeDriverFactorId,
    // The prepayment index is already a unitless behavioral score; rate
    // drivers retain the illustrative rate-to-score scaling used by the demo.
    elasticity: Math.abs(parameters.volumeElasticity) * (product.volumeDriverFactorId === "prepayment-index" ? 1 : 22),
    direction: product.volumeDirection,
    lowerBoundMultiplier: product.volumeMin,
    upperBoundMultiplier: product.volumeMax,
    adjustmentLagMonths: product.volumeLagMonths,
    migrationDestinationProductId: product.migrationDestination ?? null,
    migrationShare: product.migrationShare ?? 0,
  };
}

function toProductAssumptions(
  betaOverrides: Record<string, number>,
  parameterOverrides: ProductParameterOverrides,
): ProductAssumption[] {
  return assumptions.map<ProductAssumption>((assumption) => {
    const product = products.find((candidate) => candidate.id === assumption.productId);
    if (!product) throw new RangeError(`unknown assumption product: ${assumption.productId}`);
    const parameters = effectiveParameters(product, betaOverrides, parameterOverrides);
    const numericValue = assumption.field === "Middle beta" ? parameters.betaMid
      : assumption.field === "Repricing lag" ? parameters.repricingLagMonths
        : assumption.field === "Rate floor" ? parameters.rateFloor
          : assumption.field === "Volume elasticity" ? parameters.volumeElasticity
            : assumption.value;
    return {
      id: assumption.id,
      productId: assumption.productId,
      assumptionType: assumption.field,
      numericValue,
      textValue: null,
      unit: assumption.unit,
      confidence: assumption.confidence,
      status: (assumption.status === "follow-up" ? "draft" : assumption.status) as ProductAssumption["status"],
      sourceType: assumption.source.includes("interview") ? "interview" : assumption.source.includes("backtest") ? "historical" : "synthetic",
      sourceReference: assumption.source,
      sourceExcerpt: assumption.evidence,
      createdBy: "synthetic-seed",
      approvedBy: assumption.status === "approved" ? "demo-reviewer" : null,
      effectiveDate: assumption.updatedAt,
      version: assumption.version,
    };
  });
}

function derivedSnapshotVersion(
  betaOverrides: Record<string, number>,
  parameterOverrides: ProductParameterOverrides,
): string {
  const values = products.map((product) => ({ id: product.id, ...effectiveParameters(product, betaOverrides, parameterOverrides) }));
  const defaults = products.map((product) => ({ id: product.id, ...effectiveParameters(product, {}, {}) }));
  const serialized = JSON.stringify(values);
  if (serialized === JSON.stringify(defaults)) return "AS-3.2";

  // FNV-1a gives stable, content-addressed demo versions without introducing a
  // crypto/runtime dependency into this pure model adapter.
  let hash = 0x811c9dc5;
  for (let index = 0; index < serialized.length; index += 1) {
    hash ^= serialized.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `AS-3.${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export function buildSnapshot(
  betaOverrides: Record<string, number> = {},
  version?: string,
  parameterOverrides: ProductParameterOverrides = {},
): AssumptionSnapshot {
  return {
    version: version ?? derivedSnapshotVersion(betaOverrides, parameterOverrides),
    capturedAt: "2026-09-26T14:00:00.000Z",
    products: products.map(toProduct),
    productAssumptions: toProductAssumptions(betaOverrides, parameterOverrides),
    rateSensitivities: products.map((product) => toRateSensitivity(product, betaOverrides, parameterOverrides)),
    volumeSensitivities: products.map((product) => toVolumeSensitivity(product, betaOverrides, parameterOverrides)),
    riskFactors: riskFactors.map<RiskFactor>((factor) => ({ ...factor })),
  };
}

function scaleScenarioValue(factorId: string, value: number, variant: ScenarioVariant) {
  const base = factorById.get(factorId)?.baseValue ?? value;
  const multiplier = scenarioVariantMultiplier(variant);
  return base + (value - base) * multiplier;
}

export function buildFactorPaths(seed: StudioScenario, variant: ScenarioVariant, overrides: Record<string, number[]> = {}, horizonMonths = seed.horizonMonths): ScenarioFactorPath[] {
  const factorIds = [...new Set([...Object.keys(seed.paths), ...Object.keys(overrides)])];
  return factorIds.flatMap((riskFactorId) => {
    const seededValues = seed.paths[riskFactorId] ?? Array.from({ length: horizonMonths }, () => factorById.get(riskFactorId)?.baseValue ?? 0);
    const source = overrides[riskFactorId] ?? seededValues;
    const values = Array.from({ length: horizonMonths }, (_, index) => source[index] ?? source.at(-1) ?? factorById.get(riskFactorId)?.baseValue ?? 0);
    return values.map((value, index) => ({
    scenarioId: `${seed.id}-${variant}`,
    riskFactorId,
    month: index + 1,
    value: scaleScenarioValue(riskFactorId, value, variant),
    unit: factorById.get(riskFactorId)?.unit ?? "index",
    sourceSentence: seed.sourceSentences[riskFactorId] ?? seed.narrative,
    confidence: Math.max(0.55, seed.confidence - (variant === "central" ? 0 : 0.06)),
    userConfirmed: true,
    }));
  });
}

export function calculateStudioRun(
  scenarioId = "rapid-easing",
  variant: ScenarioVariant = "central",
  betaOverrides: Record<string, number> = {},
  runSequenceOrOptions: number | StudioRunOptions = 1,
  legacyPathOverrides: Record<string, number[]> = {},
  legacyHorizonMonths = 12,
): ScenarioRunOutput {
  const seed = scenarios.find((candidate) => candidate.id === scenarioId) ?? scenarios[0];
  const options: StudioRunOptions = typeof runSequenceOrOptions === "number"
    ? {
        runSequence: runSequenceOrOptions,
        pathOverrides: legacyPathOverrides,
        horizonMonths: legacyHorizonMonths,
      }
    : runSequenceOrOptions;
  const runSequence = options.runSequence ?? 1;
  const horizonMonths = options.horizonMonths ?? seed.horizonMonths;
  if (!Number.isInteger(runSequence) || runSequence < 1) {
    throw new RangeError("run sequence must be a positive integer");
  }
  if (!Number.isInteger(horizonMonths) || horizonMonths < 1) {
    throw new RangeError("scenario horizon must be a positive integer");
  }
  const scenarioVersion = options.scenarioVersion ?? 1;
  if (!Number.isInteger(scenarioVersion) || scenarioVersion < 1) {
    throw new RangeError("scenario version must be a positive integer");
  }
  const defaultTimestamp = new Date(
    Date.parse("2026-09-26T14:00:00.000Z") + (runSequence - 1) * 60_000,
  ).toISOString();
  const parsedTimestamp = Date.parse(options.runTimestamp ?? defaultTimestamp);
  if (!Number.isFinite(parsedTimestamp)) throw new RangeError("run timestamp must be a valid ISO date-time");
  const runTimestamp = new Date(parsedTimestamp).toISOString();
  const snapshot = options.snapshot ?? buildSnapshot(
    betaOverrides,
    options.snapshotVersion,
    options.parameterOverrides,
  );
  const scenario: Scenario = {
    id: `${seed.id}-${variant}`,
    name: `${seed.name} · ${variant[0].toUpperCase()}${variant.slice(1)}`,
    narrative: seed.narrative,
    horizonMonths,
    status: "confirmed",
    createdAt: "2026-09-26T14:00:00.000Z",
    version: scenarioVersion,
  };
  return runScenario({
    runId: options.runId ?? `RUN-${String(runSequence).padStart(4, "0")}`,
    runTimestamp,
    scenario,
    factorPaths: buildFactorPaths(seed, variant, options.pathOverrides, horizonMonths),
    snapshot,
  });
}

export function annualNii(output: ScenarioRunOutput) {
  return output.monthlyPortfolio.reduce((sum, row) => sum + row.scenarioNii, 0);
}

export function annualBaselineNii(output: ScenarioRunOutput) {
  return output.monthlyPortfolio.reduce((sum, row) => sum + row.baselineNii, 0);
}

export function portfolioNiiChange(output: ScenarioRunOutput) {
  return quantizeMoney(output.attribution.scenarioNii - output.attribution.baselineNii);
}

/** Visible synthetic maturity and capital assumptions for the hedge overlay. */
export function buildHedgeModelAssumptions(snapshot: AssumptionSnapshot): HedgeModelAssumptions {
  const discountBaseRate = snapshot.riskFactors.find((factor) => factor.id === "sofr")?.baseValue;
  if (discountBaseRate === undefined) throw new RangeError("SOFR is required for the hedge model");
  const profiles: Record<string, Omit<EveProductProfile, "productId" | "productName">> = {
    "retail-nib-dda": { maturityMonths: 36, monthlyRunoffRate: 0.012, couponBehavior: "administered", bucket: "medium" },
    "retail-savings": { maturityMonths: 36, monthlyRunoffRate: 0, couponBehavior: "administered", bucket: "medium" },
    "retail-term": { maturityMonths: 12, monthlyRunoffRate: 0.0238, couponBehavior: "fixed", bucket: "short" },
    "mortgages-fixed": { maturityMonths: 120, monthlyRunoffRate: 0.0055, couponBehavior: "fixed", bucket: "long" },
    "heloc-floating": { maturityMonths: 60, monthlyRunoffRate: 0.01, couponBehavior: "floating", bucket: "medium" },
    "commercial-ci": { maturityMonths: 36, monthlyRunoffRate: 0.007, couponBehavior: "floating", bucket: "medium" },
  };
  return {
    modelVersion: "synthetic-hedge-overlay-1.0",
    tier1Capital: 1_250_000_000,
    discountBaseRate,
    discountMethod: "Flat SOFR curve; monthly compounding. PV = sum of cashflow / (1 + rate / 12)^month.",
    eveShockMethod: "Time-zero endpoint shock: scenario month-12 SOFR sets the flat discount curve; endpoint product factors set future coupon targets.",
    couponMethod: "Monthly opening balance × coupon / 12, plus principal runoff and residual principal at maturity. Floating/administered coupons follow reviewed pricing and lag rules; existing mortgages and term deposits keep fixed coupons.",
    niiHorizonMonths: 12,
    notionalStep: 250_000_000,
    positionLimit: 2_000_000_000,
    maxBucketAdjustment: 500_000_000,
    productProfiles: snapshot.products.map((product) => {
      const profile = profiles[product.id];
      if (!profile) throw new RangeError(`no synthetic EVE maturity profile for ${product.id}`);
      return { productId: product.id, productName: product.name, ...profile };
    }),
    limitations: [
      "Synthetic Tier 1 capital and behavioral maturities require treasury review; the selected EVE tolerance is a user constraint, not a regulatory threshold.",
      "The six-product book has no separate investment portfolio. Hedge actions change a treasury swap overlay against the modeled fixed/floating exposures.",
      "EVE runs off the starting book with no new business, migration, or scenario-dependent prepayments. NII retains the existing engine's volume behavior.",
      "Flat endpoint curves omit yield-curve shape, basis risk, optionality, credit/funding spreads, collateral, execution costs, and hedge accounting.",
      "Monthly simple SOFR settlements are illustrative, not market OIS compounding or executable swap quotes.",
      "The discrete search covers at most ±$500m per bucket in $250m steps; a broader calibrated hedge universe is needed for production optimization.",
    ],
  };
}

export function baselineHedgePositions(assumptions: HedgeModelAssumptions): HedgePosition[] {
  return [
    { bucket: "short", label: "Short · 1 year", maturityMonths: 12, direction: "receive-fixed", notional: 250_000_000, fixedRate: assumptions.discountBaseRate },
    { bucket: "medium", label: "Medium · 3 years", maturityMonths: 36, direction: "pay-fixed", notional: 250_000_000, fixedRate: assumptions.discountBaseRate },
    { bucket: "long", label: "Long · 7 years", maturityMonths: 84, direction: "pay-fixed", notional: 500_000_000, fixedRate: assumptions.discountBaseRate },
  ];
}

/**
 * Deterministic hedge search, preserving every product balance and assumption.
 * ponytail: 125 transparent grid candidates; expand the calibrated universe
 * and use a solver only when real curve/hedge constraints justify it.
 */
export function optimizeBalanceSheet(input: {
  snapshot: AssumptionSnapshot;
  scenarioIds: string[];
  target: OptimizationTarget;
  maxEveLossPercent?: number;
  minAnnualNii?: number;
  maxHedgeNotional?: number;
  variant?: ScenarioVariant;
}): BalanceOptimizationResult {
  const scenarioIds = [...new Set(input.scenarioIds)];
  if (scenarioIds.length < 2) throw new RangeError("select at least two scenarios");
  if (input.target !== "earnings" && input.target !== "value") throw new RangeError("unknown optimization target");
  const assumptions = buildHedgeModelAssumptions(input.snapshot);
  const maxEveLossPercent = input.maxEveLossPercent ?? 10;
  const maxHedgeNotional = input.maxHedgeNotional ?? assumptions.positionLimit;
  if (!Number.isFinite(maxEveLossPercent) || maxEveLossPercent < 0 || maxEveLossPercent > 100) throw new RangeError("EVE loss tolerance must be between zero and 100 percent");
  if (!Number.isFinite(maxHedgeNotional) || maxHedgeNotional < 0 || maxHedgeNotional > assumptions.positionLimit) throw new RangeError("gross hedge notional must be between zero and $2bn");
  const baselinePositions = baselineHedgePositions(assumptions);
  const baseBookValue = valueBankingBook({ snapshot: input.snapshot, profiles: assumptions.productProfiles, discountRate: assumptions.discountBaseRate });
  const selectedScenarios = scenarioIds.map((id, index) => {
    const scenario = scenarios.find((candidate) => candidate.id === id);
    if (!scenario) throw new RangeError(`unknown optimization scenario: ${id}`);
    const run = calculateStudioRun(id, input.variant ?? "central", {}, { runSequence: index + 1, snapshot: input.snapshot, horizonMonths: 12 });
    const factorValues = Object.fromEntries(run.confirmedFactorPaths.filter((path) => path.month === 12).map((path) => [path.riskFactorId, path.value]));
    const floatingRates = Array.from({ length: 12 }, (_, month) => run.confirmedFactorPaths.find((path) => path.riskFactorId === "sofr" && path.month === month + 1)?.value ?? assumptions.discountBaseRate);
    const discountRate = factorValues.sofr ?? assumptions.discountBaseRate;
    return {
      scenarioId: id, scenarioName: scenario.name,
      unhedgedAnnualNii: annualNii(run), floatingRates, discountRate,
      bookEve: valueBankingBook({ snapshot: input.snapshot, profiles: assumptions.productProfiles, discountRate, factorValues }).economicValue,
    };
  });
  const evaluate = (positions: HedgePosition[]) => {
    const baseEve = quantizeMoney(baseBookValue.economicValue + hedgePresentValue(positions, assumptions.discountBaseRate));
    const results = selectedScenarios.map((scenario) => ({
      scenarioId: scenario.scenarioId,
      scenarioName: scenario.scenarioName,
      annualNii: quantizeMoney(scenario.unhedgedAnnualNii + hedgeAnnualNii(positions, scenario.floatingRates)),
      eveChange: quantizeMoney(scenario.bookEve + hedgePresentValue(positions, scenario.discountRate) - baseEve),
    }));
    const worstEveLoss = Math.max(0, ...results.map((result) => -result.eveChange));
    const metrics: HedgeOptimizationMetrics = {
      worstAnnualNii: Math.min(...results.map((result) => result.annualNii)),
      averageAnnualNii: quantizeMoney(results.reduce((sum, result) => sum + result.annualNii, 0) / results.length),
      worstEveLoss,
      eveLossPercent: worstEveLoss / assumptions.tier1Capital * 100,
      baseEve,
    };
    return { positions, results, metrics };
  };
  const baseline = evaluate(baselinePositions);
  const minAnnualNii = input.minAnnualNii ?? baseline.metrics.worstAnnualNii;
  if (!Number.isFinite(minAnnualNii)) throw new RangeError("annual NII floor must be finite");
  const feasible = (candidate: ReturnType<typeof evaluate>) => candidate.positions.reduce((total, position) => total + position.notional, 0) <= maxHedgeNotional
    && (input.target === "earnings" ? candidate.metrics.eveLossPercent <= maxEveLossPercent : candidate.metrics.worstAnnualNii >= minAnnualNii);
  const better = (candidate: ReturnType<typeof evaluate>, incumbent: ReturnType<typeof evaluate>) => input.target === "earnings"
    ? candidate.metrics.worstAnnualNii > incumbent.metrics.worstAnnualNii
      || candidate.metrics.worstAnnualNii === incumbent.metrics.worstAnnualNii && candidate.metrics.worstEveLoss < incumbent.metrics.worstEveLoss
    : candidate.metrics.worstEveLoss < incumbent.metrics.worstEveLoss
      || candidate.metrics.worstEveLoss === incumbent.metrics.worstEveLoss && candidate.metrics.worstAnnualNii > incumbent.metrics.worstAnnualNii;
  let best: ReturnType<typeof evaluate> | null = feasible(baseline) ? baseline : null;
  let searchedCandidates = 0;
  let feasibleCandidates = 0;
  for (const shortStep of [-2, -1, 0, 1, 2]) {
    for (const mediumStep of [-2, -1, 0, 1, 2]) {
      for (const longStep of [-2, -1, 0, 1, 2]) {
        const steps = [shortStep, mediumStep, longStep];
        const positions = baselinePositions.map((position, index): HedgePosition => {
          const signedNotional = (position.direction === "pay-fixed" ? 1 : -1) * position.notional + steps[index]! * assumptions.notionalStep;
          return { ...position, direction: signedNotional >= 0 ? "pay-fixed" : "receive-fixed", notional: Math.abs(signedNotional) };
        });
        searchedCandidates += 1;
        const candidate = evaluate(positions);
        if (!feasible(candidate)) continue;
        feasibleCandidates += 1;
        if (!best || better(candidate, best)) best = candidate;
      }
    }
  }
  const proposed = best ?? baseline;
  const changes = best ? proposed.positions.flatMap((position, index) => {
    const previous = baselinePositions[index]!;
    const difference = (position.direction === "pay-fixed" ? 1 : -1) * position.notional - (previous.direction === "pay-fixed" ? 1 : -1) * previous.notional;
    return difference === 0 ? [] : [{ bucket: position.bucket, direction: difference > 0 ? "pay-fixed" as const : "receive-fixed" as const, notionalChange: Math.abs(difference), proposedNotional: position.notional, proposedDirection: position.direction }];
  }) : [];
  const title = !best ? "No hedge strategy meets the selected constraint"
    : changes.length === 0 ? "Keep the current hedge positions"
      : changes.length > 1 ? "Rebalance hedge duration across time buckets"
        : changes[0]!.direction === "pay-fixed" ? "Add value protection by reducing fixed-rate duration" : "Extend fixed-rate protection for earnings";
  return {
    target: input.target, status: best ? "feasible" : "infeasible", scenarioIds,
    constraints: { maxEveLossPercent, minAnnualNii, maxHedgeNotional },
    baselineMetrics: baseline.metrics, proposedMetrics: proposed.metrics,
    recommendation: {
      id: !best ? "infeasible" : changes.length === 0 ? "hold" : "hedge-duration-rebalance",
      title,
      description: !best ? "No candidate in the disclosed hedge grid satisfies the constraint. Current positions are shown for reference; they are not a feasible recommendation. Review the limit or the hedge universe."
        : "Pay-fixed / receive-SOFR reduces fixed-rate duration and gains when rates rise; receive-fixed / pay-SOFR extends duration and supports earnings when rates fall. Treasury review is required before execution.",
      changes,
    },
    baselinePositions, proposedPositions: proposed.positions,
    baselineBucketExposures: hedgeBucketExposures({ snapshot: input.snapshot, profiles: assumptions.productProfiles, positions: baselinePositions, discountRate: assumptions.discountBaseRate }),
    proposedBucketExposures: hedgeBucketExposures({ snapshot: input.snapshot, profiles: assumptions.productProfiles, positions: proposed.positions, discountRate: assumptions.discountBaseRate }),
    assumptions, searchedCandidates, feasibleCandidates,
    scenarioResults: baseline.results.map((result, index) => ({
      scenarioId: result.scenarioId, scenarioName: result.scenarioName,
      baselineAnnualNii: result.annualNii, proposedAnnualNii: proposed.results[index]!.annualNii,
      niiChange: quantizeMoney(proposed.results[index]!.annualNii - result.annualNii),
      baselineEveChange: result.eveChange, proposedEveChange: proposed.results[index]!.eveChange,
      baselineEveLossPercent: Math.max(0, -result.eveChange) / assumptions.tier1Capital * 100,
      proposedEveLossPercent: Math.max(0, -proposed.results[index]!.eveChange) / assumptions.tier1Capital * 100,
    })),
  };
}

/** Build the severe comparison from the selected run's own paths and snapshot. */
export function severeComparisonFromRun(output: ScenarioRunOutput): ScenarioRunOutput {
  const selectedScale = scenarioVariantMultiplier(scenarioVariantFromName(output.scenario.name));
  const comparisonScenarioId = `${output.scenario.id}-severe-comparison`;
  const baseByFactor = new Map(output.snapshot.riskFactors.map((factor) => [factor.id, factor.baseValue]));
  return runScenario({
    runId: `${output.run.id}-COMPARE-SEVERE`,
    runTimestamp: output.run.completedAt ?? output.run.startedAt,
    scenario: {
      ...output.scenario,
      id: comparisonScenarioId,
      name: `${output.scenario.name.replace(/\s*·\s*(?:Mild|Central|Severe).*$/i, "")} · Severe comparison`,
      status: "confirmed",
    },
    factorPaths: output.confirmedFactorPaths.map((path) => {
      const base = baseByFactor.get(path.riskFactorId) ?? path.value;
      const centralMovement = (path.value - base) / selectedScale;
      return {
        ...path,
        scenarioId: comparisonScenarioId,
        value: base + centralMovement * scenarioVariantMultiplier("severe"),
        userConfirmed: true,
      };
    }),
    snapshot: output.snapshot,
  });
}

export function productContributions(output: ScenarioRunOutput) {
  return productNiiContributions(output).map((contribution) => ({
    ...contribution,
    name: products.find((product) => product.id === contribution.productId)?.shortName ?? contribution.name,
  }));
}

export function latestProductResults(output: ScenarioRunOutput) {
  return output.snapshot.products.map((product) => {
    const rows = output.results.filter((row) => row.productId === product.id);
    const last = rows.at(-1);
    const name = products.find((seed) => seed.id === product.id)?.shortName ?? product.name;
    return {
      productId: product.id,
      name,
      clientRate: last?.clientRate ?? product.baseClientRate,
      balance: last?.balance ?? product.currentBalance,
      rateChange: (last?.clientRate ?? product.baseClientRate) - product.baseClientRate,
      balanceChange: (last?.balance ?? product.currentBalance) - product.currentBalance,
    };
  });
}

export function sensitivityResults(output: ScenarioRunOutput) {
  const current = annualNii(output);
  const rerun = (productId: string, betaMid: number, suffix: string) => runScenario({
    runId: `${output.run.id}-SENS-${suffix}`,
    runTimestamp: output.run.completedAt ?? output.run.startedAt,
    scenario: {
      id: output.run.scenarioId,
      name: "Selected-run sensitivity",
      narrative: "One-at-a-time sensitivity using the selected run's confirmed factor paths.",
      horizonMonths: output.monthlyPortfolio.length,
      status: "confirmed",
      createdAt: output.run.startedAt,
      version: output.scenarioVersion,
    },
    factorPaths: output.confirmedFactorPaths,
    snapshot: {
      ...output.snapshot,
      rateSensitivities: output.snapshot.rateSensitivities.map((sensitivity) => sensitivity.productId === productId
        ? { ...sensitivity, betaMid }
        : sensitivity),
    },
  });
  return output.snapshot.rateSensitivities
    .filter((sensitivity) => sensitivity.betaMid > 0)
    .map((sensitivity, index) => {
      const base = sensitivity.betaMid;
      const low = rerun(sensitivity.productId, Math.max(0, base - 0.1), `${index}-LOW`);
      const high = rerun(sensitivity.productId, base + 0.1, `${index}-HIGH`);
      const name = products.find((product) => product.id === sensitivity.productId)?.shortName
        ?? output.snapshot.products.find((product) => product.id === sensitivity.productId)?.name
        ?? sensitivity.productId;
      return { name: `${name} β mid`, low: annualNii(low) - current, high: annualNii(high) - current };
    })
    .sort((a, b) => Math.max(Math.abs(b.low), Math.abs(b.high)) - Math.max(Math.abs(a.low), Math.abs(a.high)));
}
