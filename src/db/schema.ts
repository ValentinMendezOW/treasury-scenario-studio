import { sql } from "drizzle-orm";
import { integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const timestamps = {
  createdAt: text("created_at").notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text("updated_at").notNull().$defaultFn(() => new Date().toISOString()),
};

export const products = sqliteTable("products", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  segment: text("segment").notNull(),
  productType: text("product_type").notNull(),
  assetLiabilityType: text("asset_liability_type", { enum: ["asset", "liability"] }).notNull(),
  currency: text("currency").notNull().default("USD"),
  businessOwner: text("business_owner").notNull(),
  currentBalanceCents: integer("current_balance_cents").notNull(),
  baseClientRateMicros: integer("base_client_rate_micros").notNull(),
  referenceRateId: text("reference_rate_id").notNull(),
  rateType: text("rate_type", { enum: ["fixed", "floating", "administered"] }).notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  ...timestamps,
});

export const riskFactors = sqliteTable("risk_factors", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  unit: text("unit").notNull(),
  category: text("category").notNull(),
  baseValueMicros: integer("base_value_micros").notNull(),
  ...timestamps,
});

export const productAssumptions = sqliteTable("product_assumptions", {
  id: text("id").primaryKey(),
  productId: text("product_id").notNull().references(() => products.id),
  assumptionType: text("assumption_type").notNull(),
  numericValue: text("numeric_value"),
  textValue: text("text_value"),
  unit: text("unit"),
  confidence: real("confidence").notNull(),
  status: text("status", { enum: ["draft", "approved", "rejected", "superseded", "unknown"] }).notNull(),
  sourceType: text("source_type", { enum: ["interview", "document", "historical", "model", "manual", "synthetic"] }).notNull(),
  sourceReference: text("source_reference").notNull(),
  sourceExcerpt: text("source_excerpt"),
  reviewComment: text("review_comment"),
  createdBy: text("created_by").notNull(),
  approvedBy: text("approved_by"),
  effectiveDate: text("effective_date").notNull(),
  version: integer("version").notNull().default(1),
  ...timestamps,
}, (table) => [
  uniqueIndex("assumption_logical_version_idx").on(table.productId, table.assumptionType, table.version),
  uniqueIndex("assumption_single_active_idx").on(table.productId, table.assumptionType).where(sql`${table.status} <> 'superseded'`),
]);

export const rateSensitivities = sqliteTable("rate_sensitivities", {
  productId: text("product_id").primaryKey().references(() => products.id),
  pricingMechanic: text("pricing_mechanic").notNull(),
  sensitiveComponent: text("sensitive_component").notNull(),
  lowerInflectionRateMicros: integer("lower_inflection_rate_micros").notNull(),
  upperInflectionRateMicros: integer("upper_inflection_rate_micros").notNull(),
  betaLowMicros: integer("beta_low_micros").notNull(),
  betaMidMicros: integer("beta_mid_micros").notNull(),
  betaHighMicros: integer("beta_high_micros").notNull(),
  rateFloorMicros: integer("rate_floor_micros").notNull(),
  rateCapMicros: integer("rate_cap_micros").notNull(),
  lagMonths: integer("lag_months").notNull(),
  priceSetter: text("price_setter").notNull(),
  commercialMarginMicros: integer("commercial_margin_micros").notNull().default(0),
  ...timestamps,
});

export const volumeSensitivities = sqliteTable("volume_sensitivities", {
  productId: text("product_id").primaryKey().references(() => products.id),
  driverFactorId: text("driver_factor_id").notNull().references(() => riskFactors.id),
  elasticity: real("elasticity").notNull(),
  direction: text("direction", { enum: ["positive", "negative"] }).notNull(),
  lowerBoundMultiplier: real("lower_bound_multiplier").notNull(),
  upperBoundMultiplier: real("upper_bound_multiplier").notNull(),
  adjustmentLagMonths: integer("adjustment_lag_months").notNull(),
  migrationDestinationProductId: text("migration_destination_product_id").references(() => products.id),
  migrationShare: real("migration_share").notNull().default(0),
  ...timestamps,
});

export const documents = sqliteTable("documents", {
  id: text("id").primaryKey(),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  size: integer("size").notNull(),
  processingStatus: text("processing_status").notNull(),
  uploadedAt: text("uploaded_at").notNull(),
});

export const documentChunks = sqliteTable("document_chunks", {
  id: text("id").primaryKey(),
  documentId: text("document_id").notNull().references(() => documents.id),
  sequence: integer("sequence").notNull(),
  pageOrSection: text("page_or_section"),
  text: text("text").notNull(),
  searchableText: text("searchable_text").notNull(),
});

export const interviews = sqliteTable("interviews", {
  id: text("id").primaryKey(),
  productId: text("product_id").notNull().references(() => products.id),
  title: text("title").notNull(),
  status: text("status").notNull(),
  startedAt: text("started_at").notNull(),
  completedAt: text("completed_at"),
});

export const interviewMessages = sqliteTable("interview_messages", {
  id: text("id").primaryKey(),
  interviewId: text("interview_id").notNull().references(() => interviews.id),
  role: text("role", { enum: ["assistant", "user", "system"] }).notNull(),
  content: text("content").notNull(),
  createdAt: text("created_at").notNull(),
});

export const scenarios = sqliteTable("scenarios", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  narrative: text("narrative").notNull(),
  horizonMonths: integer("horizon_months").notNull(),
  status: text("status").notNull(),
  createdAt: text("created_at").notNull(),
  version: integer("version").notNull(),
});

export const scenarioFactorPaths = sqliteTable("scenario_factor_paths", {
  id: text("id").primaryKey(),
  scenarioId: text("scenario_id").notNull().references(() => scenarios.id),
  riskFactorId: text("risk_factor_id").notNull().references(() => riskFactors.id),
  month: integer("month").notNull(),
  valueMicros: integer("value_micros").notNull(),
  unit: text("unit").notNull(),
  sourceSentence: text("source_sentence").notNull(),
  confidence: real("confidence").notNull(),
  userConfirmed: integer("user_confirmed", { mode: "boolean" }).notNull(),
});

export const scenarioRuns = sqliteTable("scenario_runs", {
  id: text("id").primaryKey(),
  scenarioId: text("scenario_id").notNull().references(() => scenarios.id),
  assumptionSnapshotVersion: text("assumption_snapshot_version").notNull(),
  assumptionSnapshotJson: text("assumption_snapshot_json").notNull(),
  status: text("status").notNull(),
  startedAt: text("started_at").notNull(),
  completedAt: text("completed_at"),
  engineVersion: text("engine_version").notNull(),
  scenarioVersion: integer("scenario_version").notNull(),
  confirmedFactorPathsJson: text("confirmed_factor_paths_json").notNull().default("[]"),
  outputJson: text("output_json").notNull().default("{}"),
});

export const scenarioResults = sqliteTable("scenario_results", {
  id: text("id").primaryKey(),
  runId: text("run_id").notNull().references(() => scenarioRuns.id),
  productId: text("product_id").notNull().references(() => products.id),
  month: integer("month").notNull(),
  openingBalanceCents: integer("opening_balance_cents").notNull(),
  averageBalanceCents: integer("average_balance_cents").notNull(),
  balanceCents: integer("balance_cents").notNull(),
  clientRateMicros: integer("client_rate_micros").notNull(),
  referenceRateMicros: integer("reference_rate_micros").notNull(),
  interestAmountCents: integer("interest_amount_cents").notNull(),
  niiContributionCents: integer("nii_contribution_cents").notNull(),
  volumeChangeCents: integer("volume_change_cents").notNull(),
  priceEffectCents: integer("price_effect_cents").notNull(),
  volumeEffectCents: integer("volume_effect_cents").notNull(),
  interactionEffectCents: integer("interaction_effect_cents").notNull(),
});

export const backtests = sqliteTable("backtests", {
  id: text("id").primaryKey(),
  productId: text("product_id").notNull().references(() => products.id),
  startDate: text("start_date").notNull(),
  endDate: text("end_date").notNull(),
  assumptionVersion: integer("assumption_version").notNull(),
  mae: real("mae").notNull(),
  rmse: real("rmse").notNull(),
  directionalAccuracy: real("directional_accuracy").notNull(),
  status: text("status").notNull(),
  ...timestamps,
});

export const auditEvents = sqliteTable("audit_events", {
  id: text("id").primaryKey(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  action: text("action").notNull(),
  actor: text("actor").notNull(),
  timestamp: text("timestamp").notNull(),
  beforeJson: text("before_json"),
  afterJson: text("after_json"),
  reason: text("reason"),
});

export const businessFollowUps = sqliteTable("business_follow_ups", {
  id: text("id").primaryKey(),
  productId: text("product_id").notNull().references(() => products.id),
  question: text("question").notNull(),
  owner: text("owner").notNull(),
  status: text("status").notNull().default("open"),
  createdAt: text("created_at").notNull(),
});
