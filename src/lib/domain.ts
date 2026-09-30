/**
 * Treasury Scenario Studio domain contract.
 *
 * Rates are decimal annual rates at rest and at engine boundaries: 5.25% is
 * represented as 0.0525. Basis points are accepted only through the explicit
 * conversion helpers in `lib/engine/decimal`.
 */

export type EntityId = string;
export type IsoDate = string;
export type IsoDateTime = string;
export type DecimalRate = number;
export type MoneyAmount = number;

export type AssetLiabilityType = "asset" | "liability";
export type RateType =
  | "fixed"
  | "floating"
  | "administered"
  | "non-interest-bearing";
export type AssumptionStatus =
  | "draft"
  | "approved"
  | "rejected"
  | "superseded"
  | "unknown";
export type SourceType =
  | "interview"
  | "document"
  | "historical"
  | "model"
  | "manual"
  | "synthetic";
export type ReviewStatus = "draft" | "in-review" | "approved" | "rejected";

export interface Product {
  id: EntityId;
  name: string;
  segment: string;
  productType: string;
  assetLiabilityType: AssetLiabilityType;
  currency: string;
  businessOwner: string;
  currentBalance: MoneyAmount;
  baseClientRate: DecimalRate;
  referenceRateId: EntityId;
  rateType: RateType;
  active: boolean;
  /** Illustrative contractual/amortization runoff, expressed per month. */
  monthlyRunoffRate?: DecimalRate;
}

export interface RiskFactor {
  id: EntityId;
  name: string;
  unit: string;
  category: string;
  baseValue: number;
}

export interface ProductAssumption {
  id: EntityId;
  productId: EntityId;
  assumptionType: string;
  numericValue: number | null;
  textValue: string | null;
  unit: string | null;
  confidence: number;
  status: AssumptionStatus;
  sourceType: SourceType;
  sourceReference: string;
  sourceExcerpt: string;
  createdBy: string;
  approvedBy: string | null;
  effectiveDate: IsoDate;
  version: number;
}

export type PricingMechanic =
  | "fixed"
  | "floating-fixed-margin"
  | "administered"
  | "market-linked";
export type SensitiveComponent =
  | "ftp-only"
  | "ftp-plus-margin"
  | "full-client-rate";
export type PriceSetter = "market" | "bank" | "contract";

export interface RateSensitivity {
  productId: EntityId;
  pricingMechanic: PricingMechanic;
  sensitiveComponent: SensitiveComponent;
  lowerInflectionRate: DecimalRate;
  upperInflectionRate: DecimalRate;
  betaLow: number;
  betaMid: number;
  betaHigh: number;
  rateFloor: DecimalRate | null;
  rateCap: DecimalRate | null;
  lagMonths: number;
  priceSetter: PriceSetter;
  /** Defaults to base client rate less base reference rate. */
  fixedMargin?: DecimalRate;
  /** Incremental pass-through applied to commercial margin when applicable. */
  commercialMarginBeta?: number;
  /** Optional market spread used when a competitor factor sets price. */
  marketSpread?: DecimalRate;
  competitorFactorId?: EntityId;
}

export type VolumeDirection = "positive" | "negative";

export interface VolumeSensitivity {
  productId: EntityId;
  driverFactorId: EntityId;
  elasticity: number;
  direction: VolumeDirection;
  lowerBoundMultiplier: number;
  upperBoundMultiplier: number;
  adjustmentLagMonths: number;
  migrationDestinationProductId: EntityId | null;
  migrationShare: number;
}

export interface Document {
  id: EntityId;
  fileName: string;
  mimeType: string;
  size: number;
  processingStatus: "pending" | "processed" | "failed";
  uploadedAt: IsoDateTime;
}

export interface DocumentChunk {
  id: EntityId;
  documentId: EntityId;
  sequence: number;
  pageOrSection: string;
  text: string;
  searchableText: string;
}

export interface Interview {
  id: EntityId;
  productId: EntityId;
  title: string;
  status: "not-started" | "in-progress" | "completed";
  startedAt: IsoDateTime | null;
  completedAt: IsoDateTime | null;
}

export interface InterviewMessage {
  id: EntityId;
  interviewId: EntityId;
  role: "system" | "assistant" | "user";
  content: string;
  createdAt: IsoDateTime;
}

export interface Scenario {
  id: EntityId;
  name: string;
  narrative: string;
  horizonMonths: number;
  status: "draft" | "confirmed" | "archived";
  createdAt: IsoDateTime;
  version: number;
}

/** One persisted row in a monthly factor path. Month is one-based. */
export interface ScenarioFactorPath {
  scenarioId: EntityId;
  riskFactorId: EntityId;
  month: number;
  value: number;
  unit: string;
  sourceSentence: string;
  confidence: number;
  userConfirmed: boolean;
}

export interface ScenarioRun {
  id: EntityId;
  scenarioId: EntityId;
  assumptionSnapshotVersion: string;
  status: "pending" | "running" | "completed" | "failed";
  startedAt: IsoDateTime;
  completedAt: IsoDateTime | null;
  engineVersion: string;
}

export interface ScenarioResult {
  runId: EntityId;
  productId: EntityId;
  month: number;
  openingBalance: MoneyAmount;
  averageBalance: MoneyAmount;
  balance: MoneyAmount;
  clientRate: DecimalRate;
  referenceRate: DecimalRate;
  interestAmount: MoneyAmount;
  niiContribution: MoneyAmount;
  volumeChange: MoneyAmount;
  priceEffect: MoneyAmount;
  volumeEffect: MoneyAmount;
  interactionEffect: MoneyAmount;
  baselineNii: MoneyAmount;
}

export interface Backtest {
  id: EntityId;
  productId: EntityId;
  startDate: IsoDate;
  endDate: IsoDate;
  assumptionVersion: string;
  mae: number;
  rmse: number;
  directionalAccuracy: number;
  status: "draft" | "reviewed" | "closed";
}

export interface AuditEvent {
  id: EntityId;
  entityType: string;
  entityId: EntityId;
  action: string;
  actor: string;
  timestamp: IsoDateTime;
  beforeJson: string | null;
  afterJson: string | null;
  reason: string;
}

/**
 * Immutable calculation input captured at run time. Retaining this value with
 * a run is what makes old results reproducible after assumptions are edited.
 */
export interface AssumptionSnapshot {
  version: string;
  capturedAt: IsoDateTime;
  products: Product[];
  productAssumptions: ProductAssumption[];
  /** Draft calculation assumptions explicitly confirmed for this immutable run. */
  confirmedDraftAssumptions?: Array<{
    id: EntityId;
    version: number;
    confirmedBy: string;
    confirmedAt: IsoDateTime;
  }>;
  rateSensitivities: RateSensitivity[];
  volumeSensitivities: VolumeSensitivity[];
  riskFactors: RiskFactor[];
}

export interface ScenarioRunRequest {
  runId: EntityId;
  runTimestamp: IsoDateTime;
  scenario: Scenario;
  factorPaths: ScenarioFactorPath[];
  snapshot: AssumptionSnapshot;
}

export interface MigrationFlow {
  month: number;
  fromProductId: EntityId;
  toProductId: EntityId;
  amount: MoneyAmount;
}

export interface MonthlyPortfolioResult {
  month: number;
  baselineNii: MoneyAmount;
  scenarioNii: MoneyAmount;
  niiChange: MoneyAmount;
  openingBalance: MoneyAmount;
  closingBalance: MoneyAmount;
}

export interface AttributionBridge {
  baselineNii: MoneyAmount;
  priceEffect: MoneyAmount;
  volumeEffect: MoneyAmount;
  interactionEffect: MoneyAmount;
  scenarioNii: MoneyAmount;
}

export interface ScenarioRunOutput {
  run: ScenarioRun;
  scenario: Scenario;
  scenarioVersion: number;
  snapshot: AssumptionSnapshot;
  confirmedFactorPaths: ScenarioFactorPath[];
  results: ScenarioResult[];
  monthlyPortfolio: MonthlyPortfolioResult[];
  attribution: AttributionBridge;
  migrations: MigrationFlow[];
}

export interface BacktestMetrics {
  mae: number;
  rmse: number;
  directionalAccuracy: number;
  observationCount: number;
}

export interface RateBacktestObservation {
  date: IsoDate;
  referenceRate: DecimalRate;
  actualClientRate: DecimalRate;
}

export interface RateBacktestPoint extends RateBacktestObservation {
  predictedClientRate: DecimalRate;
  residual: DecimalRate;
}

export interface RateBacktestResult {
  points: RateBacktestPoint[];
  metrics: BacktestMetrics;
}
