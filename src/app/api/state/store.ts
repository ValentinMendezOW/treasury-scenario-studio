import "server-only";

import { randomUUID } from "node:crypto";
import { and, desc, eq, ne } from "drizzle-orm";
import { db } from "@/db/client";
import * as schema from "@/db/schema";
import type {
  AssumptionSnapshot,
  PriceSetter,
  PricingMechanic,
  ProductAssumption,
  RateSensitivity,
  RateType,
  ScenarioRunOutput,
  SensitiveComponent,
  SourceType,
  VolumeDirection,
} from "@/lib/domain";
import { runScenario } from "@/lib/engine";
import { SYNTHETIC_LABEL } from "@/lib/seeds";

const RATE_SCALE = 1_000_000;
const MONEY_SCALE = 100;
const runoffByProduct: Record<string, number> = {
  "retail-nib-dda": 0.012,
  "retail-savings": 0,
  "retail-term": 0.0238,
  "mortgages-fixed": 0.0055,
  "heloc-floating": 0.01,
  "commercial-ci": 0.007,
};

export const DISCLAIMER = SYNTHETIC_LABEL;
const DOCUMENT_CHUNK_CHARACTERS = 4_000;

const toRate = (value: number) => value / RATE_SCALE;
const toMoney = (value: number) => value / MONEY_SCALE;
const toRateUnits = (value: number) => Math.round(value * RATE_SCALE);
const toMoneyUnits = (value: number) => Math.round(value * MONEY_SCALE);

function validateNumericAssumption(type: string, value: number | null | undefined) {
  if (value === null || value === undefined) return;
  if (!Number.isFinite(value)) throw new Error(`${type} must be finite.`);
  if (type.toLowerCase().includes("beta") && (value < 0 || value > 2)) throw new Error("Beta must be between 0 and 2.");
  if (type === "Repricing lag" && (!Number.isInteger(value) || value < 0 || value > 60)) throw new Error("Repricing lag must be a whole number from 0 to 60 months.");
  if (type === "Rate floor" && (value < -0.1 || value > 1)) throw new Error("Rate floor must be a decimal rate between -0.10 and 1.00.");
  if (type === "Volume elasticity" && (value < -10 || value > 10)) throw new Error("Volume elasticity must be between -10 and 10.");
}

function assumptionValue(row: typeof schema.productAssumptions.$inferSelect): ProductAssumption {
  const numericValue = row.numericValue === null ? null : Number(row.numericValue);
  return {
    id: row.id,
    productId: row.productId,
    assumptionType: row.assumptionType,
    numericValue: numericValue !== null && Number.isFinite(numericValue) ? numericValue : null,
    textValue: row.textValue,
    unit: row.unit,
    confidence: row.confidence,
    status: row.status,
    sourceType: row.sourceType,
    sourceReference: row.sourceReference,
    sourceExcerpt: row.sourceExcerpt ?? "",
    createdBy: row.createdBy,
    approvedBy: row.approvedBy,
    effectiveDate: row.effectiveDate,
    version: row.version,
  };
}

function productValue(row: typeof schema.products.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    segment: row.segment,
    productType: row.productType,
    assetLiabilityType: row.assetLiabilityType,
    currency: row.currency,
    businessOwner: row.businessOwner,
    currentBalance: toMoney(row.currentBalanceCents),
    baseClientRate: toRate(row.baseClientRateMicros),
    referenceRateId: row.referenceRateId,
    rateType: row.rateType as RateType,
    active: row.active,
    monthlyRunoffRate: runoffByProduct[row.id] ?? 0.001,
  };
}

type DatabaseReader = Pick<typeof db, "select">;

export interface AssumptionConfirmation {
  productId: string;
  assumptionType: string;
  version: number;
}

const calculationAssumptionTypes = new Set(["Middle beta", "Repricing lag", "Rate floor", "Volume elasticity"]);

function currentSnapshot(
  client: DatabaseReader,
  version: string,
  capturedAt: string,
  confirmations: readonly AssumptionConfirmation[],
  actor: string,
): AssumptionSnapshot {
  const productRows = client.select().from(schema.products).all();
  const assumptionRows = client.select().from(schema.productAssumptions)
    .where(ne(schema.productAssumptions.status, "superseded")).all();
  const rateRows = client.select().from(schema.rateSensitivities).all();
  const volumeRows = client.select().from(schema.volumeSensitivities).all();
  const factorRows = client.select().from(schema.riskFactors).all();
  const currentAssumptions = assumptionRows.map(assumptionValue);
  const confirmationKeys = new Set(confirmations.map((item) => `${item.productId}:${item.assumptionType}:${item.version}`));
  const confirmedDraftAssumptions: NonNullable<AssumptionSnapshot["confirmedDraftAssumptions"]> = [];
  for (const confirmation of confirmations) {
    const assumption = currentAssumptions.find((item) => item.productId === confirmation.productId
      && item.assumptionType === confirmation.assumptionType
      && item.version === confirmation.version);
    if (!assumption || assumption.status !== "draft" || !calculationAssumptionTypes.has(assumption.assumptionType)) {
      throw new Error(`Assumption confirmation ${confirmation.productId} ${confirmation.assumptionType} v${confirmation.version} does not match a current draft calculation assumption.`);
    }
    confirmedDraftAssumptions.push({ id: assumption.id, version: assumption.version, confirmedBy: actor, confirmedAt: capturedAt });
  }
  const numericAssumption = (productId: string, type: string) => {
    const assumption = currentAssumptions
      .filter((item) => item.productId === productId
        && item.assumptionType === type)
      .sort((left, right) => right.version - left.version)[0];
    if (!assumption || assumption.numericValue === null) throw new Error(`${productId} ${type} has no governed numeric value.`);
    if (assumption.status === "unknown" || assumption.status === "rejected") throw new Error(`${productId} ${type} is ${assumption.status} and must be resolved before calculation.`);
    if (assumption.status === "draft" && !confirmationKeys.has(`${assumption.productId}:${assumption.assumptionType}:${assumption.version}`)) {
      throw new Error(`${productId} ${type} draft v${assumption.version} requires explicit run confirmation.`);
    }
    return assumption.numericValue;
  };

  return {
    version,
    capturedAt,
    products: productRows.map(productValue),
    productAssumptions: currentAssumptions,
    confirmedDraftAssumptions,
    rateSensitivities: rateRows.map((row): RateSensitivity => {
      const storedMargin = toRate(row.commercialMarginMicros);
      const pricingMechanic = row.pricingMechanic as PricingMechanic;
      return {
        productId: row.productId,
        pricingMechanic,
        sensitiveComponent: row.sensitiveComponent as SensitiveComponent,
        lowerInflectionRate: toRate(row.lowerInflectionRateMicros),
        upperInflectionRate: toRate(row.upperInflectionRateMicros),
        betaLow: toRate(row.betaLowMicros),
        betaMid: numericAssumption(row.productId, "Middle beta"),
        betaHigh: toRate(row.betaHighMicros),
        rateFloor: numericAssumption(row.productId, "Rate floor"),
        rateCap: toRate(row.rateCapMicros),
        lagMonths: numericAssumption(row.productId, "Repricing lag"),
        priceSetter: row.priceSetter as PriceSetter,
        fixedMargin: pricingMechanic === "floating-fixed-margin" ? storedMargin : undefined,
        commercialMarginBeta: pricingMechanic === "administered" ? storedMargin : undefined,
        competitorFactorId: pricingMechanic === "market-linked" || row.productId === "retail-savings" ? "competitor-rate" : undefined,
        marketSpread: pricingMechanic === "market-linked" ? storedMargin : undefined,
      };
    }),
    volumeSensitivities: volumeRows.map((row) => {
      const scale = row.driverFactorId === "prepayment-index" ? 1 : 22;
      const rawElasticity = numericAssumption(row.productId, "Volume elasticity");
      return {
        productId: row.productId,
        driverFactorId: row.driverFactorId,
        elasticity: Math.abs(rawElasticity) * scale,
        direction: row.direction as VolumeDirection,
        lowerBoundMultiplier: row.lowerBoundMultiplier,
        upperBoundMultiplier: row.upperBoundMultiplier,
        adjustmentLagMonths: row.adjustmentLagMonths,
        migrationDestinationProductId: row.migrationDestinationProductId,
        migrationShare: row.migrationShare,
      };
    }),
    riskFactors: factorRows.map((row) => ({
      id: row.id,
      name: row.name,
      unit: row.unit,
      category: row.category,
      baseValue: toRate(row.baseValueMicros),
    })),
  };
}

export function listAssumptions() {
  return db.select().from(schema.productAssumptions)
    .orderBy(schema.productAssumptions.productId, schema.productAssumptions.assumptionType, desc(schema.productAssumptions.version))
    .all()
    .map((row) => ({ ...assumptionValue(row), reviewComment: row.reviewComment, createdAt: row.createdAt, updatedAt: row.updatedAt }));
}

export interface NewAssumption {
  id?: string;
  productId: string;
  assumptionType: string;
  numericValue?: number | null;
  textValue?: string | null;
  unit?: string | null;
  confidence: number;
  status: "draft" | "approved" | "rejected" | "unknown";
  sourceType: SourceType;
  sourceReference: string;
  sourceExcerpt?: string | null;
  reviewComment?: string | null;
  actor: string;
  effectiveDate: string;
}

export function createAssumption(input: NewAssumption) {
  validateNumericAssumption(input.assumptionType, input.numericValue);
  const timestamp = new Date().toISOString();
  const id = input.id ?? `ASM-${randomUUID()}`;
  return db.transaction((tx) => {
    const existing = tx.select({ id: schema.productAssumptions.id }).from(schema.productAssumptions)
      .where(and(
        eq(schema.productAssumptions.productId, input.productId),
        eq(schema.productAssumptions.assumptionType, input.assumptionType),
      )).get();
    if (existing) throw new Error("An assumption for this product and type already exists; create a new immutable version instead.");
    const row: typeof schema.productAssumptions.$inferInsert = {
      id,
      productId: input.productId,
      assumptionType: input.assumptionType,
      numericValue: input.numericValue === null || input.numericValue === undefined ? null : String(input.numericValue),
      textValue: input.textValue ?? null,
      unit: input.unit ?? null,
      confidence: input.confidence,
      status: input.status,
      sourceType: input.sourceType,
      sourceReference: input.sourceReference,
      sourceExcerpt: input.sourceExcerpt ?? null,
      reviewComment: input.reviewComment ?? null,
      createdBy: input.actor,
      approvedBy: input.status === "approved" ? input.actor : null,
      effectiveDate: input.effectiveDate,
      version: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    tx.insert(schema.productAssumptions).values(row).run();
    tx.insert(schema.auditEvents).values({
      id: `AUDIT-${randomUUID()}`,
      entityType: "product_assumption",
      entityId: id,
      action: "created",
      actor: input.actor,
      timestamp,
      beforeJson: null,
      afterJson: JSON.stringify(row),
      reason: input.reviewComment ?? "Assumption created",
    }).run();
    return assumptionValue(row as typeof schema.productAssumptions.$inferSelect);
  });
}

export interface AssumptionChange {
  id: string;
  numericValue?: number | null;
  textValue?: string | null;
  unit?: string | null;
  confidence?: number;
  sourceType?: SourceType;
  sourceReference?: string;
  sourceExcerpt?: string | null;
  status?: "draft" | "approved" | "rejected" | "unknown";
  reviewComment?: string | null;
  actor: string;
  reason: string;
  effectiveDate?: string;
}

export function versionAssumption(input: AssumptionChange) {
  const timestamp = new Date().toISOString();
  return db.transaction((tx) => {
    const current = tx.select().from(schema.productAssumptions)
      .where(eq(schema.productAssumptions.id, input.id)).get();
    if (!current) throw new Error("Assumption not found.");
    if (current.status === "superseded") throw new Error("A superseded assumption cannot be edited.");
    const candidateNumeric = input.numericValue === undefined ? (current.numericValue === null ? null : Number(current.numericValue)) : input.numericValue;
    validateNumericAssumption(current.assumptionType, candidateNumeric);
    if (current.assumptionType === "Rate floor" && candidateNumeric !== null && candidateNumeric !== undefined) {
      const sensitivity = tx.select().from(schema.rateSensitivities).where(eq(schema.rateSensitivities.productId, current.productId)).get();
      if (sensitivity && candidateNumeric > toRate(sensitivity.rateCapMicros)) throw new Error("Rate floor cannot exceed the product rate cap.");
    }

    const nextId = `${current.id.replace(/-v\d+(?:-[a-f0-9]+)?$/i, "")}-v${current.version + 1}-${randomUUID().slice(0, 8)}`;
    const next: typeof schema.productAssumptions.$inferInsert = {
      ...current,
      id: nextId,
      numericValue: input.numericValue === undefined ? current.numericValue : input.numericValue === null ? null : String(input.numericValue),
      textValue: input.textValue === undefined ? current.textValue : input.textValue,
      unit: input.unit === undefined ? current.unit : input.unit,
      confidence: input.confidence ?? current.confidence,
      sourceType: input.sourceType ?? current.sourceType,
      sourceReference: input.sourceReference ?? current.sourceReference,
      sourceExcerpt: input.sourceExcerpt === undefined ? current.sourceExcerpt : input.sourceExcerpt,
      status: input.status ?? "draft",
      reviewComment: input.reviewComment === undefined ? current.reviewComment : input.reviewComment,
      createdBy: input.actor,
      approvedBy: input.status === "approved" ? input.actor : null,
      effectiveDate: input.effectiveDate ?? timestamp.slice(0, 10),
      version: current.version + 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    tx.update(schema.productAssumptions)
      .set({ status: "superseded", updatedAt: timestamp })
      .where(eq(schema.productAssumptions.id, current.id)).run();
    tx.insert(schema.productAssumptions).values(next).run();
    tx.insert(schema.auditEvents).values({
      id: `AUDIT-${randomUUID()}`,
      entityType: "product_assumption",
      entityId: nextId,
      action: next.status === "approved" ? "approved" : next.status === "rejected" ? "rejected" : "versioned",
      actor: input.actor,
      timestamp,
      beforeJson: JSON.stringify(current),
      afterJson: JSON.stringify(next),
      reason: input.reason,
    }).run();
    return { previousId: current.id, assumption: assumptionValue(next as typeof schema.productAssumptions.$inferSelect) };
  });
}

export interface ScenarioInput {
  id?: string;
  name: string;
  narrative: string;
  horizonMonths: number;
  version?: number;
  factorPaths: Array<{
    riskFactorId: string;
    monthlyValues: number[];
    unit: string;
    sourceSentence: string;
    confidence: number;
    userConfirmed: boolean;
  }>;
}

export function saveScenarioDraft(input: ScenarioInput & { actor: string }) {
  const timestamp = new Date().toISOString();
  const scenarioId = input.id ?? `DRAFT-${randomUUID()}`;
  const row = {
    id: scenarioId,
    name: input.name,
    narrative: input.narrative,
    horizonMonths: input.horizonMonths,
    status: "draft",
    createdAt: timestamp,
    version: input.version ?? 1,
  };
  return db.transaction((tx) => {
    const existing = tx.select({ id: schema.scenarios.id }).from(schema.scenarios)
      .where(eq(schema.scenarios.id, scenarioId)).get();
    if (existing) {
      throw new Error("Scenario ID already exists. Save the draft with a new immutable scenario ID.");
    }
    tx.insert(schema.scenarios).values(row).run();
    const paths = input.factorPaths.flatMap((path) => path.monthlyValues.map((value, index) => ({
      id: `${scenarioId}-${path.riskFactorId}-${index + 1}`,
      scenarioId,
      riskFactorId: path.riskFactorId,
      month: index + 1,
      valueMicros: toRateUnits(value),
      unit: path.unit,
      sourceSentence: path.sourceSentence,
      confidence: path.confidence,
      userConfirmed: path.userConfirmed,
    })));
    if (paths.length) tx.insert(schema.scenarioFactorPaths).values(paths).run();
    tx.insert(schema.auditEvents).values({
      id: `AUDIT-${randomUUID()}`,
      entityType: "scenario",
      entityId: scenarioId,
      action: "draft_saved",
      actor: input.actor,
      timestamp,
      beforeJson: null,
      afterJson: JSON.stringify({ ...row, factorPathCount: input.factorPaths.length }),
      reason: "Scenario draft saved for later review",
    }).run();
    return { ...row, factorPaths: input.factorPaths };
  });
}

export function createScenarioRun(input: {
  scenarioId?: string;
  scenario?: ScenarioInput;
  actor: string;
  assumptionConfirmations: AssumptionConfirmation[];
}) {
  const timestamp = new Date().toISOString();
  const runId = `RUN-${randomUUID()}`;
  const snapshotVersion = `AS-${timestamp.replace(/[-:.TZ]/g, "").slice(0, 14)}-${randomUUID().slice(0, 6)}`;

  return db.transaction((tx) => {
    let scenarioRow: typeof schema.scenarios.$inferSelect | undefined;
    if (input.scenario) {
      const scenarioId = input.scenario.id ?? `SCN-${randomUUID()}`;
      scenarioRow = {
        id: scenarioId,
        name: input.scenario.name,
        narrative: input.scenario.narrative,
        horizonMonths: input.scenario.horizonMonths,
        status: "confirmed",
        createdAt: timestamp,
        version: input.scenario.version ?? 1,
      };
      tx.insert(schema.scenarios).values(scenarioRow).run();
      const paths = input.scenario.factorPaths.flatMap((path) => path.monthlyValues.map((value, index) => ({
        id: `${scenarioId}-${path.riskFactorId}-${index + 1}-${randomUUID().slice(0, 6)}`,
        scenarioId,
        riskFactorId: path.riskFactorId,
        month: index + 1,
        valueMicros: toRateUnits(value),
        unit: path.unit,
        sourceSentence: path.sourceSentence,
        confidence: path.confidence,
        userConfirmed: path.userConfirmed,
      })));
      if (paths.length > 0) tx.insert(schema.scenarioFactorPaths).values(paths).run();
      tx.insert(schema.auditEvents).values({
        id: `AUDIT-${randomUUID()}`,
        entityType: "scenario",
        entityId: scenarioId,
        action: "created",
        actor: input.actor,
        timestamp,
        beforeJson: null,
        afterJson: JSON.stringify(scenarioRow),
        reason: "Confirmed scenario created for deterministic run",
      }).run();
    } else if (input.scenarioId) {
      scenarioRow = tx.select().from(schema.scenarios).where(eq(schema.scenarios.id, input.scenarioId)).get();
    }
    if (!scenarioRow) throw new Error("Scenario not found.");
    if (scenarioRow.status !== "confirmed") throw new Error("Scenario must be confirmed before calculation.");

    const factorRows = tx.select().from(schema.scenarioFactorPaths)
      .where(eq(schema.scenarioFactorPaths.scenarioId, scenarioRow.id)).all();
    const snapshot = currentSnapshot(tx as unknown as DatabaseReader, snapshotVersion, timestamp, input.assumptionConfirmations, input.actor);
    const output = runScenario({
      runId,
      runTimestamp: timestamp,
      scenario: {
        id: scenarioRow.id,
        name: scenarioRow.name,
        narrative: scenarioRow.narrative,
        horizonMonths: scenarioRow.horizonMonths,
        status: "confirmed",
        createdAt: scenarioRow.createdAt,
        version: scenarioRow.version,
      },
      factorPaths: factorRows.map((row) => ({
        scenarioId: row.scenarioId,
        riskFactorId: row.riskFactorId,
        month: row.month,
        value: toRate(row.valueMicros),
        unit: row.unit,
        sourceSentence: row.sourceSentence,
        confidence: row.confidence,
        userConfirmed: row.userConfirmed,
      })),
      snapshot,
    });

    tx.insert(schema.scenarioRuns).values({
      id: runId,
      scenarioId: scenarioRow.id,
      assumptionSnapshotVersion: snapshot.version,
      assumptionSnapshotJson: JSON.stringify(snapshot),
      status: output.run.status,
      startedAt: timestamp,
      completedAt: timestamp,
      engineVersion: output.run.engineVersion,
      scenarioVersion: scenarioRow.version,
      confirmedFactorPathsJson: JSON.stringify(factorRows.map((row) => ({
        riskFactorId: row.riskFactorId,
        month: row.month,
        value: toRate(row.valueMicros),
        unit: row.unit,
        sourceSentence: row.sourceSentence,
        confidence: row.confidence,
        userConfirmed: row.userConfirmed,
      }))),
      outputJson: JSON.stringify(output),
    }).run();
    tx.insert(schema.scenarioResults).values(output.results.map((result) => ({
      id: `${runId}-${result.productId}-${result.month}`,
      runId,
      productId: result.productId,
      month: result.month,
      openingBalanceCents: toMoneyUnits(result.openingBalance),
      averageBalanceCents: toMoneyUnits(result.averageBalance),
      balanceCents: toMoneyUnits(result.balance),
      clientRateMicros: toRateUnits(result.clientRate),
      referenceRateMicros: toRateUnits(result.referenceRate),
      interestAmountCents: toMoneyUnits(result.interestAmount),
      niiContributionCents: toMoneyUnits(result.niiContribution),
      volumeChangeCents: toMoneyUnits(result.volumeChange),
      priceEffectCents: toMoneyUnits(result.priceEffect),
      volumeEffectCents: toMoneyUnits(result.volumeEffect),
      interactionEffectCents: toMoneyUnits(result.interactionEffect),
    }))).run();
    tx.insert(schema.auditEvents).values({
      id: `AUDIT-${randomUUID()}`,
      entityType: "scenario_run",
      entityId: runId,
      action: "completed",
      actor: input.actor,
      timestamp,
      beforeJson: null,
      afterJson: JSON.stringify({ scenarioId: scenarioRow.id, snapshotVersion: snapshot.version, engineVersion: output.run.engineVersion, confirmedDraftAssumptions: snapshot.confirmedDraftAssumptions }),
      reason: "Deterministic scenario calculation",
    }).run();
    return output;
  });
}

function resultValue(row: typeof schema.scenarioResults.$inferSelect) {
  return {
    id: row.id,
    runId: row.runId,
    productId: row.productId,
    month: row.month,
    openingBalance: toMoney(row.openingBalanceCents),
    averageBalance: toMoney(row.averageBalanceCents),
    balance: toMoney(row.balanceCents),
    clientRate: toRate(row.clientRateMicros),
    referenceRate: toRate(row.referenceRateMicros),
    interestAmount: toMoney(row.interestAmountCents),
    niiContribution: toMoney(row.niiContributionCents),
    volumeChange: toMoney(row.volumeChangeCents),
    priceEffect: toMoney(row.priceEffectCents),
    volumeEffect: toMoney(row.volumeEffectCents),
    interactionEffect: toMoney(row.interactionEffectCents),
  };
}

export function getRuns(runId?: string) {
  if (runId) {
    const run = db.select().from(schema.scenarioRuns).where(eq(schema.scenarioRuns.id, runId)).get();
    if (!run) return null;
    const output = JSON.parse(run.outputJson) as ScenarioRunOutput;
    const results = db.select().from(schema.scenarioResults).where(eq(schema.scenarioResults.runId, runId)).all().map(resultValue);
    return {
      ...run,
      scenario: output.scenario,
      assumptionSnapshot: JSON.parse(run.assumptionSnapshotJson) as AssumptionSnapshot,
      confirmedFactorPaths: JSON.parse(run.confirmedFactorPathsJson) as unknown,
      output,
      results,
      assumptionSnapshotJson: undefined,
      confirmedFactorPathsJson: undefined,
      outputJson: undefined,
    };
  }
  return db.select().from(schema.scenarioRuns).orderBy(desc(schema.scenarioRuns.startedAt)).all().map((run) => ({
    ...run,
    assumptionSnapshotJson: undefined,
    confirmedFactorPathsJson: undefined,
    outputJson: undefined,
  }));
}

export function getState() {
  const productRows = db.select().from(schema.products).all();
  const factorRows = db.select().from(schema.riskFactors).all();
  const scenarioRows = db.select().from(schema.scenarios).all();
  const pathRows = db.select().from(schema.scenarioFactorPaths).all();
  const latestRunRow = db.select().from(schema.scenarioRuns).orderBy(desc(schema.scenarioRuns.startedAt)).limit(1).get();
  const latestStoredRun = latestRunRow ? getRuns(latestRunRow.id) : null;
  return {
    disclaimer: DISCLAIMER,
    products: productRows.map(productValue),
    riskFactors: factorRows.map((row) => ({ ...row, baseValue: toRate(row.baseValueMicros), baseValueMicros: undefined })),
    assumptions: listAssumptions(),
    scenarios: scenarioRows.map((scenario) => ({
      ...scenario,
      factorPaths: pathRows.filter((path) => path.scenarioId === scenario.id).map((path) => ({
        riskFactorId: path.riskFactorId,
        month: path.month,
        value: toRate(path.valueMicros),
        unit: path.unit,
        sourceSentence: path.sourceSentence,
        confidence: path.confidence,
        userConfirmed: path.userConfirmed,
      })),
    })),
    runs: getRuns(),
    latestRun: latestStoredRun && "output" in latestStoredRun ? latestStoredRun.output : null,
    backtests: db.select().from(schema.backtests).orderBy(desc(schema.backtests.updatedAt)).all(),
    auditEvents: db.select().from(schema.auditEvents).orderBy(desc(schema.auditEvents.timestamp)).limit(100).all(),
    interviews: db.select().from(schema.interviews).all(),
    interviewMessages: db.select().from(schema.interviewMessages).orderBy(schema.interviewMessages.createdAt).all(),
    documents: db.select().from(schema.documents).orderBy(desc(schema.documents.uploadedAt)).all(),
    businessFollowUps: db.select().from(schema.businessFollowUps).orderBy(desc(schema.businessFollowUps.createdAt)).all(),
  };
}

export function getExportData(type: "hypotheses" | "run" | "audit" | "backtests", runId?: string) {
  if (type === "hypotheses") return listAssumptions();
  if (type === "run") {
    if (!runId) throw new Error("runId is required for a run export.");
    const run = getRuns(runId);
    if (!run) throw new Error("Run not found.");
    return run;
  }
  if (type === "audit") return db.select().from(schema.auditEvents).orderBy(desc(schema.auditEvents.timestamp)).all();
  return db.select().from(schema.backtests).orderBy(desc(schema.backtests.updatedAt)).all();
}

export function createBusinessFollowUp(input: { productId: string; question: string; owner: string; actor: string }) {
  const timestamp = new Date().toISOString();
  const row = {
    id: `FOLLOWUP-${randomUUID()}`,
    productId: input.productId,
    question: input.question,
    owner: input.owner,
    status: "open",
    createdAt: timestamp,
  };
  return db.transaction((tx) => {
    const product = tx.select({ id: schema.products.id }).from(schema.products).where(eq(schema.products.id, input.productId)).get();
    if (!product) throw new Error("Product not found.");
    tx.insert(schema.businessFollowUps).values(row).run();
    tx.insert(schema.auditEvents).values({
      id: `AUDIT-${randomUUID()}`,
      entityType: "business_follow_up",
      entityId: row.id,
      action: "created",
      actor: input.actor,
      timestamp,
      beforeJson: null,
      afterJson: JSON.stringify(row),
      reason: "Calibration question routed to the named business owner",
    }).run();
    return row;
  });
}

export function persistParsedDocument(input: {
  fileName: string;
  mimeType: string;
  size: number;
  text: string;
  pageCount?: number;
  actor: string;
}) {
  const timestamp = new Date().toISOString();
  const documentId = `DOC-${randomUUID()}`;
  const chunks = Array.from(
    { length: Math.ceil(input.text.length / DOCUMENT_CHUNK_CHARACTERS) },
    (_, index) => input.text.slice(index * DOCUMENT_CHUNK_CHARACTERS, (index + 1) * DOCUMENT_CHUNK_CHARACTERS),
  ).filter(Boolean);
  return db.transaction((tx) => {
    tx.insert(schema.documents).values({
      id: documentId,
      fileName: input.fileName,
      mimeType: input.mimeType,
      size: input.size,
      processingStatus: "parsed",
      uploadedAt: timestamp,
    }).run();
    if (chunks.length) {
      tx.insert(schema.documentChunks).values(chunks.map((text, index) => ({
        id: `${documentId}-CHUNK-${index + 1}`,
        documentId,
        sequence: index + 1,
        pageOrSection: input.pageCount ? `Parsed from ${input.pageCount} page${input.pageCount === 1 ? "" : "s"}` : null,
        text,
        searchableText: text.toLocaleLowerCase("en-US"),
      }))).run();
    }
    tx.insert(schema.auditEvents).values({
      id: `AUDIT-${randomUUID()}`,
      entityType: "document",
      entityId: documentId,
      action: "parsed",
      actor: input.actor,
      timestamp,
      beforeJson: null,
      afterJson: JSON.stringify({
        fileName: input.fileName,
        mimeType: input.mimeType,
        size: input.size,
        chunkCount: chunks.length,
        pageCount: input.pageCount ?? null,
      }),
      reason: "Uploaded evidence parsed and retained for assumption traceability",
    }).run();
    return { id: documentId, chunkCount: chunks.length, uploadedAt: timestamp };
  });
}

export function appendInterviewMessages(input: {
  interviewId: string;
  productId: string;
  title: string;
  messages: Array<{ role: "assistant" | "user"; content: string }>;
  completed: boolean;
  actor: string;
}) {
  const timestamp = new Date().toISOString();
  return db.transaction((tx) => {
    const product = tx.select({ id: schema.products.id }).from(schema.products).where(eq(schema.products.id, input.productId)).get();
    if (!product) throw new Error("Product not found.");
    const existing = tx.select().from(schema.interviews).where(eq(schema.interviews.id, input.interviewId)).get();
    if (existing?.status === "completed" && !input.completed) throw new Error("Completed interviews cannot be reopened; start a new interview session.");
    if (!existing) {
      tx.insert(schema.interviews).values({
        id: input.interviewId,
        productId: input.productId,
        title: input.title,
        status: input.completed ? "completed" : "in_progress",
        startedAt: timestamp,
        completedAt: input.completed ? timestamp : null,
      }).run();
    } else {
      tx.update(schema.interviews).set({
        status: input.completed ? "completed" : "in_progress",
        completedAt: input.completed ? timestamp : null,
      }).where(eq(schema.interviews.id, input.interviewId)).run();
    }
    const rows = input.messages.map((message, index) => ({
      id: `MSG-${randomUUID()}`,
      interviewId: input.interviewId,
      role: message.role,
      content: message.content,
      createdAt: new Date(Date.now() + index).toISOString(),
    }));
    if (rows.length) tx.insert(schema.interviewMessages).values(rows).run();
    tx.insert(schema.auditEvents).values({
      id: `AUDIT-${randomUUID()}`,
      entityType: "interview",
      entityId: input.interviewId,
      action: input.completed ? "completed" : "message_added",
      actor: input.actor,
      timestamp,
      beforeJson: null,
      afterJson: JSON.stringify({ messageCount: rows.length, status: input.completed ? "completed" : "in_progress" }),
      reason: "Guided interview progressed",
    }).run();
    return { interviewId: input.interviewId, messageIds: rows.map((row) => row.id), status: input.completed ? "completed" : "in_progress" };
  });
}
