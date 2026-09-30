import type {
  DecimalRate,
  Product,
  RateSensitivity,
} from "../domain";
import {
  RATE_SCALE,
  divideRounded,
  fromRateUnits,
  quantizeRate,
  toRateUnits,
} from "./decimal";

export interface RateTargetInput {
  product: Product;
  sensitivity: RateSensitivity;
  baseReferenceRate: DecimalRate;
  scenarioReferenceRate: DecimalRate;
  competitorRate?: DecimalRate;
  baseCompetitorRate?: DecimalRate;
}

export interface RateCurvePoint {
  referenceRate: DecimalRate;
  clientRate: DecimalRate;
  region: "low" | "mid" | "high";
}

export interface RateResponseVisualization {
  points: RateCurvePoint[];
  lowerInflectionRate: DecimalRate;
  upperInflectionRate: DecimalRate;
  current: RateCurvePoint;
  selected: RateCurvePoint;
}

function validateCurve(sensitivity: RateSensitivity): void {
  if (sensitivity.lowerInflectionRate > sensitivity.upperInflectionRate) {
    throw new RangeError("lower inflection rate must not exceed upper inflection rate");
  }
  for (const [name, value] of [
    ["betaLow", sensitivity.betaLow],
    ["betaMid", sensitivity.betaMid],
    ["betaHigh", sensitivity.betaHigh],
  ] as const) {
    if (!Number.isFinite(value)) throw new RangeError(`${name} must be finite`);
  }
}

/**
 * Integrates beta over the full path from the base to scenario reference rate.
 * Splitting the interval at both inflection points makes the response continuous
 * and correctly handles either shock direction.
 */
export function integratePiecewiseBeta(
  baseReferenceRate: DecimalRate,
  scenarioReferenceRate: DecimalRate,
  sensitivity: Pick<
    RateSensitivity,
    | "lowerInflectionRate"
    | "upperInflectionRate"
    | "betaLow"
    | "betaMid"
    | "betaHigh"
  >,
): DecimalRate {
  validateCurve(sensitivity as RateSensitivity);
  const start = toRateUnits(baseReferenceRate);
  const finish = toRateUnits(scenarioReferenceRate);
  if (start === finish) return 0;

  const sign = finish > start ? 1n : -1n;
  const low = finish > start ? start : finish;
  const high = finish > start ? finish : start;
  const lower = toRateUnits(sensitivity.lowerInflectionRate);
  const upper = toRateUnits(sensitivity.upperInflectionRate);
  const betaLow = toRateUnits(sensitivity.betaLow);
  const betaMid = toRateUnits(sensitivity.betaMid);
  const betaHigh = toRateUnits(sensitivity.betaHigh);

  const overlap = (left: bigint, right: bigint): bigint => {
    const boundedLeft = left > low ? left : low;
    const boundedRight = right < high ? right : high;
    return boundedRight > boundedLeft ? boundedRight - boundedLeft : 0n;
  };

  const lowWidth = high <= lower ? high - low : low < lower ? lower - low : 0n;
  const midWidth = overlap(lower, upper);
  const highWidth = low >= upper ? high - low : high > upper ? high - upper : 0n;
  const scaledIntegral =
    lowWidth * betaLow + midWidth * betaMid + highWidth * betaHigh;

  return fromRateUnits(
    sign * divideRounded(scaledIntegral, BigInt(RATE_SCALE)),
  );
}

export function applyRateBounds(
  rate: DecimalRate,
  floor: DecimalRate | null,
  cap: DecimalRate | null,
): DecimalRate {
  if (floor !== null && cap !== null && floor > cap) {
    throw new RangeError("rate floor must not exceed rate cap");
  }
  return quantizeRate(Math.min(cap ?? Infinity, Math.max(floor ?? -Infinity, rate)));
}

/** Returns the contractual target before any monthly lag is applied. */
export function calculateTargetClientRate(input: RateTargetInput): DecimalRate {
  const { product, sensitivity, baseReferenceRate, scenarioReferenceRate } = input;
  validateCurve(sensitivity);

  let target: DecimalRate;
  if (product.rateType === "fixed" || sensitivity.pricingMechanic === "fixed") {
    target = product.baseClientRate;
  } else if (sensitivity.sensitiveComponent === "ftp-only") {
    // FTP moves inside the product economics, but no approved rule changes the
    // external client rate. The prototype's client-interest engine stays flat.
    target = product.baseClientRate;
  } else if (sensitivity.pricingMechanic === "floating-fixed-margin") {
    const margin = sensitivity.fixedMargin ?? product.baseClientRate - baseReferenceRate;
    target = scenarioReferenceRate + margin;
  } else if (
    sensitivity.pricingMechanic === "market-linked" &&
    sensitivity.priceSetter === "market" &&
    input.competitorRate !== undefined
  ) {
    const baseCompetitor = input.baseCompetitorRate ?? baseReferenceRate;
    target = product.baseClientRate + integratePiecewiseBeta(
      baseCompetitor,
      input.competitorRate,
      sensitivity,
    );
  } else {
    const passThrough = integratePiecewiseBeta(
      baseReferenceRate,
      scenarioReferenceRate,
      sensitivity,
    );
    const marginResponse =
      sensitivity.sensitiveComponent === "ftp-plus-margin"
        ? (scenarioReferenceRate - baseReferenceRate) *
          (sensitivity.commercialMarginBeta ?? 0)
        : 0;
    target = product.baseClientRate + passThrough + marginResponse;
  }

  return applyRateBounds(target, sensitivity.rateFloor, sensitivity.rateCap);
}

/**
 * Transparent lag rule: R_t = R_(t-1) + (Target_t - R_(t-1)) / L.
 * L=0 reprices immediately; L>0 closes 1/L of the remaining gap each month.
 */
export function nextLaggedValue(
  previous: number,
  target: number,
  lagMonths: number,
): number {
  if (!Number.isInteger(lagMonths) || lagMonths < 0) {
    throw new RangeError("lag months must be a non-negative integer");
  }
  return lagMonths === 0
    ? quantizeRate(target)
    : quantizeRate(previous + (target - previous) / lagMonths);
}

export function laggedConvergence(
  initialValue: number,
  targets: readonly number[],
  lagMonths: number,
): number[] {
  let previous = quantizeRate(initialValue);
  return targets.map((target) => {
    previous = nextLaggedValue(previous, target, lagMonths);
    return previous;
  });
}

/** Data contract for a UI curve visualizer; it contains no chart dependency. */
export function buildRateResponseCurve(
  product: Product,
  sensitivity: RateSensitivity,
  baseReferenceRate: DecimalRate,
  scenarioReferenceRate: DecimalRate,
  pointCount = 41,
): RateCurvePoint[] {
  if (!Number.isInteger(pointCount) || pointCount < 2) {
    throw new RangeError("point count must be an integer of at least two");
  }
  const padding = Math.max(
    0.005,
    Math.abs(sensitivity.upperInflectionRate - sensitivity.lowerInflectionRate) / 2,
  );
  const minimum = Math.min(
    baseReferenceRate,
    scenarioReferenceRate,
    sensitivity.lowerInflectionRate - padding,
  );
  const maximum = Math.max(
    baseReferenceRate,
    scenarioReferenceRate,
    sensitivity.upperInflectionRate + padding,
  );

  return Array.from({ length: pointCount }, (_, index) => {
    const referenceRate = quantizeRate(
      minimum + ((maximum - minimum) * index) / (pointCount - 1),
    );
    const clientRate = calculateTargetClientRate({
      product,
      sensitivity,
      baseReferenceRate,
      scenarioReferenceRate: referenceRate,
    });
    return {
      referenceRate,
      clientRate,
      region:
        referenceRate < sensitivity.lowerInflectionRate
          ? "low"
          : referenceRate <= sensitivity.upperInflectionRate
            ? "mid"
            : "high",
    };
  });
}

export function buildRateResponseVisualization(
  product: Product,
  sensitivity: RateSensitivity,
  baseReferenceRate: DecimalRate,
  scenarioReferenceRate: DecimalRate,
  pointCount = 41,
): RateResponseVisualization {
  const point = (referenceRate: DecimalRate): RateCurvePoint => ({
    referenceRate,
    clientRate: calculateTargetClientRate({
      product,
      sensitivity,
      baseReferenceRate,
      scenarioReferenceRate: referenceRate,
    }),
    region:
      referenceRate < sensitivity.lowerInflectionRate
        ? "low"
        : referenceRate <= sensitivity.upperInflectionRate
          ? "mid"
          : "high",
  });
  return {
    points: buildRateResponseCurve(
      product,
      sensitivity,
      baseReferenceRate,
      scenarioReferenceRate,
      pointCount,
    ),
    lowerInflectionRate: sensitivity.lowerInflectionRate,
    upperInflectionRate: sensitivity.upperInflectionRate,
    current: point(baseReferenceRate),
    selected: point(scenarioReferenceRate),
  };
}
