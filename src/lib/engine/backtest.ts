import type {
  BacktestMetrics,
  Product,
  RateBacktestObservation,
  RateBacktestResult,
  RateSensitivity,
  VolumeSensitivity,
} from "../domain";
import { quantizeMoney, quantizeRate } from "./decimal";
import { calculateTargetClientRate, laggedConvergence } from "./rate";
import { laggedVolumeMultipliers, volumeMultiplierFromSensitivity } from "./volume";

export interface VolumeBacktestObservation {
  date: string;
  offeredRate: number;
  comparisonRate: number;
  actualBalance: number;
}

export interface VolumeBacktestPoint extends VolumeBacktestObservation {
  predictedBalance: number;
  residual: number;
}

export interface VolumeBacktestResult {
  points: VolumeBacktestPoint[];
  metrics: BacktestMetrics;
}

function assertComparableSeries(
  actual: readonly number[],
  predicted: readonly number[],
): void {
  if (actual.length === 0 || actual.length !== predicted.length) {
    throw new RangeError("actual and predicted series must have the same non-zero length");
  }
  if (![...actual, ...predicted].every(Number.isFinite)) {
    throw new RangeError("backtest observations must be finite");
  }
}

export function calculateBacktestMetrics(
  actual: readonly number[],
  predicted: readonly number[],
): BacktestMetrics {
  assertComparableSeries(actual, predicted);
  const errors = actual.map((value, index) => value - (predicted[index] ?? 0));
  const mae = errors.reduce((sum, error) => sum + Math.abs(error), 0) / errors.length;
  const rmse = Math.sqrt(
    errors.reduce((sum, error) => sum + error * error, 0) / errors.length,
  );

  let directionMatches = 0;
  for (let index = 1; index < actual.length; index += 1) {
    const actualDirection = Math.sign((actual[index] ?? 0) - (actual[index - 1] ?? 0));
    const predictedDirection = Math.sign(
      (predicted[index] ?? 0) - (predicted[index - 1] ?? 0),
    );
    if (actualDirection === predictedDirection) directionMatches += 1;
  }
  const directionalAccuracy =
    actual.length === 1 ? 0 : directionMatches / (actual.length - 1);

  return {
    mae: quantizeRate(mae),
    rmse: quantizeRate(rmse),
    directionalAccuracy: quantizeRate(directionalAccuracy),
    observationCount: actual.length,
  };
}

/** Historical replay through the same target-rate and lag functions as a run. */
export function backtestRateResponse(
  product: Product,
  sensitivity: RateSensitivity,
  observations: readonly RateBacktestObservation[],
  baseReferenceRate = observations[0]?.referenceRate,
): RateBacktestResult {
  if (baseReferenceRate === undefined || observations.length === 0) {
    throw new RangeError("at least one historical observation is required");
  }
  const targets = observations.map((observation) =>
    calculateTargetClientRate({
      product,
      sensitivity,
      baseReferenceRate,
      scenarioReferenceRate: observation.referenceRate,
    }),
  );
  const predicted = laggedConvergence(
    product.baseClientRate,
    targets,
    sensitivity.lagMonths,
  );
  const points = observations.map((observation, index) => ({
    ...observation,
    predictedClientRate: predicted[index] ?? product.baseClientRate,
    residual: quantizeRate(
      observation.actualClientRate -
        (predicted[index] ?? product.baseClientRate),
    ),
  }));
  return {
    points,
    metrics: calculateBacktestMetrics(
      observations.map((observation) => observation.actualClientRate),
      predicted,
    ),
  };
}

/** Historical replay through the same bounded response and lag as a run. */
export function backtestVolumeResponse(
  initialBalance: number,
  sensitivity: VolumeSensitivity,
  observations: readonly VolumeBacktestObservation[],
): VolumeBacktestResult {
  if (!Number.isFinite(initialBalance) || initialBalance < 0 || observations.length === 0) {
    throw new RangeError("a non-negative opening balance and observations are required");
  }
  const targets = observations.map((observation) =>
    volumeMultiplierFromSensitivity(
      observation.offeredRate,
      observation.comparisonRate,
      sensitivity,
    ),
  );
  const multipliers = laggedVolumeMultipliers(
    targets,
    sensitivity.adjustmentLagMonths,
  );
  const predicted = multipliers.map((multiplier) =>
    quantizeMoney(initialBalance * multiplier),
  );
  return {
    points: observations.map((observation, index) => ({
      ...observation,
      predictedBalance: predicted[index] ?? initialBalance,
      residual: quantizeMoney(observation.actualBalance - (predicted[index] ?? initialBalance)),
    })),
    metrics: calculateBacktestMetrics(
      observations.map((observation) => observation.actualBalance),
      predicted,
    ),
  };
}
