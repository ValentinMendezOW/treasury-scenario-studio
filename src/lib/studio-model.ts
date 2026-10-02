import type {
  AssumptionSnapshot, Product, ProductAssumption, RateSensitivity, RiskFactor,
  Scenario, ScenarioFactorPath, ScenarioRunOutput, VolumeSensitivity,
} from "./domain";
import { productNiiContributions, quantizeMoney, runScenario } from "./engine";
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

export type OptimizationTarget = "average-annual-nii" | "worst-case-annual-nii";

export interface BalanceOptimizationResult {
  target: OptimizationTarget;
  scenarioIds: string[];
  reallocationShare: number;
  fromProductId: string | null;
  toProductId: string | null;
  transferAmount: number;
  baselineScore: number;
  optimizedScore: number;
  scenarioResults: Array<{
    scenarioId: string;
    scenarioName: string;
    baselineAnnualNii: number;
    optimizedAnnualNii: number;
    improvement: number;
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

/**
 * Deterministic, transparent one-step balance reallocation search. It preserves
 * total balances within the asset or liability side and never mutates the
 * governed snapshot; the result is a proposal for human review.
 */
export function optimizeBalanceSheet(input: {
  snapshot: AssumptionSnapshot;
  scenarioIds: string[];
  target: OptimizationTarget;
  reallocationShare: number;
  variant?: ScenarioVariant;
}): BalanceOptimizationResult {
  const scenarioIds = [...new Set(input.scenarioIds)];
  if (scenarioIds.length < 2) throw new RangeError("select at least two scenarios");
  if (!Number.isFinite(input.reallocationShare) || input.reallocationShare <= 0 || input.reallocationShare > 0.25) {
    throw new RangeError("reallocation share must be greater than zero and no more than 25%");
  }
  const selectedScenarios = scenarioIds.map((id) => {
    const scenario = scenarios.find((candidate) => candidate.id === id);
    if (!scenario) throw new RangeError(`unknown optimization scenario: ${id}`);
    return scenario;
  });
  const variant = input.variant ?? "central";
  const evaluate = (snapshot: AssumptionSnapshot, suffix: string) => selectedScenarios.map((scenario, index) => ({
    scenarioId: scenario.id,
    scenarioName: scenario.name,
    annualNii: annualNii(calculateStudioRun(scenario.id, variant, {}, {
      runId: `OPT-${suffix}-${index + 1}`,
      runSequence: index + 1,
      snapshot,
      horizonMonths: scenario.horizonMonths,
    })),
  }));
  const score = (values: Array<{ annualNii: number }>) => input.target === "worst-case-annual-nii"
    ? Math.min(...values.map((item) => item.annualNii))
    : values.reduce((sum, item) => sum + item.annualNii, 0) / values.length;

  const baseline = evaluate(input.snapshot, "BASE");
  let best = {
    fromProductId: null as string | null,
    toProductId: null as string | null,
    transferAmount: 0,
    score: score(baseline),
    values: baseline,
  };

  for (const from of input.snapshot.products) {
    for (const to of input.snapshot.products) {
      if (from.id === to.id || from.assetLiabilityType !== to.assetLiabilityType) continue;
      const transferAmount = quantizeMoney(from.currentBalance * input.reallocationShare);
      const candidateSnapshot: AssumptionSnapshot = {
        ...input.snapshot,
        version: `${input.snapshot.version}-OPT-${from.id}-${to.id}`,
        products: input.snapshot.products.map((product) => product.id === from.id
          ? { ...product, currentBalance: quantizeMoney(product.currentBalance - transferAmount) }
          : product.id === to.id
            ? { ...product, currentBalance: quantizeMoney(product.currentBalance + transferAmount) }
            : product),
      };
      const values = evaluate(candidateSnapshot, `${from.id}-${to.id}`);
      const candidateScore = score(values);
      if (candidateScore > best.score) {
        best = { fromProductId: from.id, toProductId: to.id, transferAmount, score: candidateScore, values };
      }
    }
  }

  return {
    target: input.target,
    scenarioIds,
    reallocationShare: input.reallocationShare,
    fromProductId: best.fromProductId,
    toProductId: best.toProductId,
    transferAmount: best.transferAmount,
    baselineScore: score(baseline),
    optimizedScore: best.score,
    scenarioResults: baseline.map((baselineResult, index) => ({
      scenarioId: baselineResult.scenarioId,
      scenarioName: baselineResult.scenarioName,
      baselineAnnualNii: baselineResult.annualNii,
      optimizedAnnualNii: best.values[index]?.annualNii ?? baselineResult.annualNii,
      improvement: quantizeMoney((best.values[index]?.annualNii ?? baselineResult.annualNii) - baselineResult.annualNii),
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
