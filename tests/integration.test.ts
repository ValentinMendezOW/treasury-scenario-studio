import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { resetDatabase, seedDatabase } from "../scripts/database";
import type { AssumptionSnapshot } from "../src/lib/domain";
import { backtestRateResponse, backtestVolumeResponse } from "../src/lib/engine/backtest";
import { history, SYNTHETIC_LABEL } from "../src/lib/seeds";

vi.mock("server-only", () => ({}));

let temporaryDirectory: string;
let databaseUrl: string;
let assumptionsApi: typeof import("../src/app/api/assumptions/route");
let exportsApi: typeof import("../src/app/api/exports/route");
let healthApi: typeof import("../src/app/api/health/route");
let runsApi: typeof import("../src/app/api/runs/route");
let documentApi: typeof import("../src/app/api/ai/document/route");
let followUpsApi: typeof import("../src/app/api/follow-ups/route");
let scenariosApi: typeof import("../src/app/api/scenarios/route");
let stateApi: typeof import("../src/app/api/state/route");

const calculationAssumptionTypes = new Set([
  "Middle beta",
  "Repricing lag",
  "Rate floor",
  "Volume elasticity",
]);

interface StoredAssumption {
  id: string;
  productId: string;
  assumptionType: string;
  numericValue: number | null;
  version: number;
  status: string;
}

function request(path: string, method = "GET", body?: unknown) {
  return new NextRequest(`http://studio.test${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
  });
}

async function currentAssumptions(): Promise<StoredAssumption[]> {
  const response = assumptionsApi.GET();
  expect(response.status).toBe(200);
  return ((await response.json()) as { assumptions: StoredAssumption[] }).assumptions
    .filter((assumption) => assumption.status !== "superseded");
}

async function currentDraftCalculationAssumptions(): Promise<StoredAssumption[]> {
  return (await currentAssumptions()).filter((assumption) =>
    assumption.status === "draft" && calculationAssumptionTypes.has(assumption.assumptionType));
}

function confirmationsFor(assumptions: readonly StoredAssumption[]) {
  return assumptions.map(({ productId, assumptionType, version }) => ({ productId, assumptionType, version }));
}

async function versionNumericAssumption(
  productId: string,
  assumptionType: string,
  numericValue: number,
): Promise<StoredAssumption> {
  const current = (await currentAssumptions()).find((assumption) =>
    assumption.productId === productId && assumption.assumptionType === assumptionType);
  expect(current, `${productId} ${assumptionType} should exist`).toBeTruthy();
  const response = await assumptionsApi.PATCH(request("/api/assumptions", "PATCH", {
    id: current!.id,
    numericValue,
    status: "draft",
    actor: "scenario-owner",
    reason: "Versioned explicitly for the governed custom-scenario integration test.",
  }));
  expect(response.status).toBe(200);
  const body = await response.json() as { previousId: string; assumption: StoredAssumption };
  expect(body.previousId).toBe(current!.id);
  expect(body.assumption).toMatchObject({
    productId,
    assumptionType,
    numericValue,
    status: "draft",
    version: current!.version + 1,
  });
  return body.assumption;
}

beforeAll(async () => {
  temporaryDirectory = mkdtempSync(join(tmpdir(), "treasury-scenario-test-"));
  databaseUrl = `file:${join(temporaryDirectory, "integration.sqlite")}`;
  resetDatabase(databaseUrl);
  process.env.DATABASE_URL = databaseUrl;
  process.env.DEMO_MODE = "true";
  vi.resetModules();
  assumptionsApi = await import("../src/app/api/assumptions/route");
  exportsApi = await import("../src/app/api/exports/route");
  healthApi = await import("../src/app/api/health/route");
  runsApi = await import("../src/app/api/runs/route");
  documentApi = await import("../src/app/api/ai/document/route");
  followUpsApi = await import("../src/app/api/follow-ups/route");
  scenariosApi = await import("../src/app/api/scenarios/route");
  stateApi = await import("../src/app/api/state/route");
});

afterAll(async () => {
  const { db } = await import("../src/db/client");
  db.$client.close();
  delete (globalThis as { treasuryDb?: unknown }).treasuryDb;
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

describe("local persistence workflow", () => {
  it("reports the exact setup health contract without exposing configuration values", async () => {
    const response = healthApi.GET();
    const health = await response.json();
    expect(health).toMatchObject({
      database: "connected",
      seed: "loaded",
      ai: "mock",
      uploadParser: "available",
      demoMode: true,
      productCount: 6,
    });
    expect(JSON.stringify(health)).not.toContain("OPENAI_API_KEY");
  });

  it("resets and idempotently seeds the six-product synthetic studio", async () => {
    seedDatabase(databaseUrl);
    const response = stateApi.GET();
    expect(response.status).toBe(200);
    const state = await response.json();
    expect(state.disclaimer).toBe(SYNTHETIC_LABEL);
    expect(state.products).toHaveLength(6);
    expect(state.scenarios).toHaveLength(3);
    expect(state.assumptions).toHaveLength(24);
    expect(state.backtests).toHaveLength(2);
    expect(state.products.find((product: { id: string }) => product.id === "retail-term").rateType).toBe("administered");
  });

  it("requires exact current draft confirmations and rejects ad hoc run overrides", async () => {
    const currentDrafts = await currentDraftCalculationAssumptions();
    expect(currentDrafts.length).toBeGreaterThan(0);

    const missingResponse = await runsApi.POST(request("/api/runs", "POST", {
      scenarioId: "rapid-easing",
      actor: "integration-reviewer",
    }));
    expect(missingResponse.status).toBe(409);
    expect((await missingResponse.json()).error).toContain("requires explicit run confirmation");

    const [firstDraft, ...remainingDrafts] = currentDrafts;
    const staleResponse = await runsApi.POST(request("/api/runs", "POST", {
      scenarioId: "rapid-easing",
      actor: "integration-reviewer",
      assumptionConfirmations: confirmationsFor([
        { ...firstDraft!, version: firstDraft!.version + 1 },
        ...remainingDrafts,
      ]),
    }));
    expect(staleResponse.status).toBe(409);
    expect((await staleResponse.json()).error).toContain("does not match a current draft calculation assumption");

    const overrideResponse = await runsApi.POST(request("/api/runs", "POST", {
      scenarioId: "rapid-easing",
      actor: "integration-reviewer",
      assumptionConfirmations: confirmationsFor(currentDrafts),
      parameterOverrides: { "retail-savings": { betaMid: 0.99 } },
    }));
    expect(overrideResponse.status).toBe(400);
    const overrideBody = await overrideResponse.json();
    expect(overrideBody.error).toBe("Invalid scenario run request.");
    expect(overrideBody.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "unrecognized_keys", keys: ["parameterOverrides"] }),
    ]));
  });

  it("rejects duplicate assumption creation instead of bypassing immutable versioning", async () => {
    const response = await assumptionsApi.POST(request("/api/assumptions", "POST", {
      id: "duplicate-savings-beta",
      productId: "retail-savings",
      assumptionType: "Middle beta",
      numericValue: 0.61,
      unit: "x",
      confidence: 0.9,
      status: "draft",
      sourceType: "manual",
      sourceReference: "Integration duplicate check",
      sourceExcerpt: "This row must not bypass the immutable versioning route.",
      actor: "integration-reviewer",
      effectiveDate: "2026-09-26",
    }));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("create a new immutable version instead");
  });

  it("approves a new immutable assumption version and preserves prior run snapshots", async () => {
    const firstDrafts = await currentDraftCalculationAssumptions();
    const firstRunResponse = await runsApi.POST(request("/api/runs", "POST", {
      scenarioId: "rapid-easing",
      actor: "integration-reviewer",
      assumptionConfirmations: confirmationsFor(firstDrafts),
    }));
    expect(firstRunResponse.status).toBe(201);
    const firstRunBody = await firstRunResponse.json();
    const firstRunId = firstRunBody.output.run.id as string;
    expect(firstRunBody.output.results).toHaveLength(72);
    expect(firstRunBody.output.snapshot.confirmedDraftAssumptions).toHaveLength(firstDrafts.length);
    expect(firstRunBody.output.snapshot.confirmedDraftAssumptions).toEqual(expect.arrayContaining(
      firstDrafts.map((assumption) => expect.objectContaining({ id: assumption.id, version: assumption.version })),
    ));
    expect(firstRunBody.output.results.find((row: { productId: string; month: number }) =>
      row.productId === "retail-term" && row.month === 12)!.clientRate).not.toBe(0.0475);

    const approvalResponse = await assumptionsApi.PATCH(request("/api/assumptions", "PATCH", {
      id: "retail-savings-beta-mid-v3",
      numericValue: 0.62,
      status: "approved",
      actor: "integration-reviewer",
      reason: "Approved after synthetic business-owner review.",
      reviewComment: "Evidence reconciled to the 36-month backtest.",
    }));
    expect(approvalResponse.status).toBe(200);
    const approval = await approvalResponse.json();
    expect(approval.assumption.version).toBe(4);
    expect(approval.assumption.status).toBe("approved");
    expect(approval.assumption.approvedBy).toBe("integration-reviewer");

    seedDatabase(databaseUrl);
    const assumptionsResponse = assumptionsApi.GET();
    const assumptionsBody = await assumptionsResponse.json();
    expect(assumptionsBody.assumptions.find((item: { id: string }) => item.id === "retail-savings-beta-mid-v3").status).toBe("superseded");
    expect(assumptionsBody.assumptions.find((item: { id: string }) => item.id === approval.assumption.id).status).toBe("approved");

    const secondDrafts = await currentDraftCalculationAssumptions();
    const secondRunResponse = await runsApi.POST(request("/api/runs", "POST", {
      scenarioId: "rapid-easing",
      actor: "integration-reviewer",
      assumptionConfirmations: confirmationsFor(secondDrafts),
    }));
    expect(secondRunResponse.status).toBe(201);
    const secondRunBody = await secondRunResponse.json();
    const secondRunId = secondRunBody.output.run.id as string;

    const firstStoredResponse = runsApi.GET(request(`/api/runs?id=${firstRunId}`));
    const firstStored = (await firstStoredResponse.json()).run;
    const secondStoredResponse = runsApi.GET(request(`/api/runs?id=${secondRunId}`));
    const secondStored = (await secondStoredResponse.json()).run;
    const savingsRate = (run: { assumptionSnapshot: { rateSensitivities: Array<{ productId: string; betaMid: number }> } }) =>
      run.assumptionSnapshot.rateSensitivities.find((item) => item.productId === "retail-savings")!.betaMid;

    expect(savingsRate(firstStored)).toBe(0.55);
    expect(savingsRate(secondStored)).toBe(0.62);
    expect(firstStored.assumptionSnapshotVersion).not.toBe(secondStored.assumptionSnapshotVersion);
    expect(firstStored.scenario).toEqual(firstStored.output.scenario);
    expect(secondStored.scenario).toEqual(secondStored.output.scenario);

    const [{ db }, dbSchema, { eq }] = await Promise.all([
      import("../src/db/client"),
      import("../src/db/schema"),
      import("drizzle-orm"),
    ]);
    const storedScenario = db.select().from(dbSchema.scenarios)
      .where(eq(dbSchema.scenarios.id, "rapid-easing")).get();
    if (!storedScenario) throw new Error("Rapid-easing scenario fixture is missing.");
    db.update(dbSchema.scenarios).set({ name: "Mutable join sentinel" })
      .where(eq(dbSchema.scenarios.id, "rapid-easing")).run();
    try {
      const lockedResponse = runsApi.GET(request(`/api/runs?id=${firstRunId}`));
      const lockedRun = (await lockedResponse.json()).run;
      expect(lockedRun.scenario).toEqual(firstStored.output.scenario);
      expect(lockedRun.scenario.name).not.toBe("Mutable join sentinel");
    } finally {
      db.update(dbSchema.scenarios).set({ name: storedScenario.name })
        .where(eq(dbSchema.scenarios.id, "rapid-easing")).run();
    }
  });

  it("creates, confirms, calculates, and audits a custom scenario atomically", async () => {
    const governedValues = new Map([
      ["Middle beta", 0.67],
      ["Repricing lag", 1],
      ["Rate floor", 0.002],
      ["Volume elasticity", 2.1],
    ]);
    const versioned: StoredAssumption[] = [];
    for (const [assumptionType, numericValue] of governedValues) {
      versioned.push(await versionNumericAssumption("retail-savings", assumptionType, numericValue));
    }
    const currentDrafts = await currentDraftCalculationAssumptions();

    const response = await runsApi.POST(request("/api/runs", "POST", {
      actor: "scenario-owner",
      assumptionConfirmations: confirmationsFor(currentDrafts),
      scenario: {
        id: "integration-flat-policy",
        name: "Integration flat policy",
        narrative: "Hold the policy rate flat for twelve months.",
        horizonMonths: 12,
        factorPaths: [{
          riskFactorId: "policy-rate",
          monthlyValues: Array(12).fill(0.0525),
          unit: "%",
          sourceSentence: "Hold the policy rate flat for twelve months.",
          confidence: 1,
          userConfirmed: true,
        }],
      },
    }));
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.output.run.status).toBe("completed");
    expect(body.output.results).toHaveLength(72);
    expect(body.output.snapshot.rateSensitivities.find((item: { productId: string }) => item.productId === "retail-savings")).toMatchObject({ betaMid: 0.67, lagMonths: 1, rateFloor: 0.002 });
    expect(body.output.snapshot.volumeSensitivities.find((item: { productId: string }) => item.productId === "retail-savings").elasticity).toBeCloseTo(46.2);
    expect(body.output.snapshot.confirmedDraftAssumptions).toEqual(expect.arrayContaining(
      versioned.map((assumption) => expect.objectContaining({ id: assumption.id, version: assumption.version })),
    ));
    for (const assumption of versioned) {
      expect(body.output.snapshot.productAssumptions).toContainEqual(expect.objectContaining({
        id: assumption.id,
        version: assumption.version,
        numericValue: assumption.numericValue,
        status: "draft",
      }));
    }

    const state = await stateApi.GET().json();
    expect(state.scenarios.some((scenario: { id: string }) => scenario.id === "integration-flat-policy")).toBe(true);
    expect(state.auditEvents.some((event: { entityId: string; action: string }) => event.entityId === body.output.run.id && event.action === "completed")).toBe(true);
  });

  it("persists a parsed evidence document and a reviewable scenario draft", async () => {
    const form = new FormData();
    form.append("file", new File([
      "Retail savings pricing is administered by the bank. The middle beta is 0.58 with a two-month lag.",
    ], "integration-evidence.txt", { type: "text/plain" }));
    const documentResponse = await documentApi.POST(new NextRequest("http://studio.test/api/ai/document", {
      method: "POST",
      body: form,
      headers: { "content-length": "512", origin: "http://studio.test" },
    }));
    expect(documentResponse.status).toBe(200);
    const documentBody = await documentResponse.json();
    expect(documentBody.document).toMatchObject({ fileName: "integration-evidence.txt", chunkCount: 1 });

    const draftResponse = await scenariosApi.POST(request("/api/scenarios", "POST", {
      id: "DRAFT-INTEGRATION",
      name: "Integration draft",
      narrative: "Hold policy rates flat while the scenario is reviewed.",
      horizonMonths: 6,
      factorPaths: [{
        riskFactorId: "policy-rate",
        monthlyValues: Array(6).fill(0.0525),
        unit: "%",
        sourceSentence: "Hold policy rates flat while the scenario is reviewed.",
        confidence: 0.9,
        userConfirmed: false,
      }],
      actor: "integration-reviewer",
    }));
    expect(draftResponse.status).toBe(201);

    const overwriteResponse = await scenariosApi.POST(request("/api/scenarios", "POST", {
      id: "DRAFT-INTEGRATION",
      name: "Overwritten integration draft",
      narrative: "This must not replace the immutable first draft.",
      horizonMonths: 6,
      factorPaths: [{
        riskFactorId: "policy-rate",
        monthlyValues: Array(6).fill(0.06),
        unit: "%",
        sourceSentence: "Attempted replacement.",
        confidence: 0.5,
        userConfirmed: false,
      }],
      actor: "integration-reviewer",
    }));
    expect(overwriteResponse.status).toBe(409);

    const followUpQuestion = "Approval requested for a persisted calibration candidate.";
    const followUpResponse = await followUpsApi.POST(request("/api/follow-ups", "POST", {
      productId: "retail-savings",
      owner: "Elena Ruiz",
      question: followUpQuestion,
      actor: "integration-reviewer",
    }));
    expect(followUpResponse.status).toBe(201);

    const state = await stateApi.GET().json();
    expect(state.documents.find((item: { id: string }) => item.id === documentBody.document.id)).toMatchObject({
      fileName: "integration-evidence.txt",
      processingStatus: "parsed",
    });
    const persistedDraft = state.scenarios.find((item: { id: string }) => item.id === "DRAFT-INTEGRATION");
    expect(persistedDraft).toMatchObject({
      name: "Integration draft",
      narrative: "Hold policy rates flat while the scenario is reviewed.",
      horizonMonths: 6,
      status: "draft",
    });
    expect(persistedDraft.factorPaths).toHaveLength(6);
    expect(persistedDraft.factorPaths[0]).toMatchObject({
      riskFactorId: "policy-rate",
      month: 1,
      value: 0.0525,
      sourceSentence: "Hold policy rates flat while the scenario is reviewed.",
      confidence: 0.9,
      userConfirmed: false,
    });
    expect(state.businessFollowUps).toContainEqual(expect.objectContaining({
      productId: "retail-savings",
      owner: "Elena Ruiz",
      question: followUpQuestion,
      status: "open",
    }));
    expect(state.auditEvents.some((event: { entityId: string; action: string }) => event.entityId === "DRAFT-INTEGRATION" && event.action === "draft_saved")).toBe(true);
  });

  it("produces and persists a 36-month forward-model rate and volume backtest", async () => {
    const storedRunResponse = runsApi.GET(request("/api/runs?id=RUN-0001"));
    const storedRun = (await storedRunResponse.json()).run as { assumptionSnapshot: AssumptionSnapshot };
    const product = storedRun.assumptionSnapshot.products.find((item) => item.id === "retail-savings");
    const rateSensitivity = storedRun.assumptionSnapshot.rateSensitivities.find((item) => item.productId === "retail-savings");
    const volumeSensitivity = storedRun.assumptionSnapshot.volumeSensitivities.find((item) => item.productId === "retail-savings");
    expect(product && rateSensitivity && volumeSensitivity).toBeTruthy();

    const rateReplay = backtestRateResponse(product!, rateSensitivity!, history.map((point) => ({
      date: `${point.month}-01`,
      referenceRate: point.policyRate,
      actualClientRate: point.savingsObservedRate,
    })));
    const volumeReplay = backtestVolumeResponse(history[0]!.savingsObservedBalance, volumeSensitivity!, history.map((point, index) => ({
      date: `${point.month}-01`,
      offeredRate: rateReplay.points[index]?.predictedClientRate ?? point.savingsPredictedRate,
      comparisonRate: point.competitorRate,
      actualBalance: point.savingsObservedBalance,
    })));
    expect(rateReplay.points).toHaveLength(36);
    expect(volumeReplay.points).toHaveLength(36);
    expect(rateReplay.points.every((point) => Number.isFinite(point.residual))).toBe(true);
    expect(volumeReplay.points.every((point) => Number.isFinite(point.residual))).toBe(true);

    const exportResponse = exportsApi.GET(request("/api/exports?type=backtests&format=json"));
    const exported = await exportResponse.json() as { data: Array<{ id: string; mae: number; rmse: number; directionalAccuracy: number }> };
    const rateRow = exported.data.find((item) => item.id === "BT-SAV-RATE-36M");
    const volumeRow = exported.data.find((item) => item.id === "BT-SAV-BALANCE-36M");
    expect(rateRow).toMatchObject({
      mae: rateReplay.metrics.mae,
      rmse: rateReplay.metrics.rmse,
      directionalAccuracy: rateReplay.metrics.directionalAccuracy,
    });
    expect(volumeRow).toMatchObject({
      mae: volumeReplay.metrics.mae,
      rmse: volumeReplay.metrics.rmse,
      directionalAccuracy: volumeReplay.metrics.directionalAccuracy,
    });
  });

  it("exports traceable runs and persisted backtests with the synthetic-data label", async () => {
    const runsResponse = runsApi.GET(request("/api/runs"));
    const runId = (await runsResponse.json()).runs[0].id as string;
    const csvResponse = exportsApi.GET(request(`/api/exports?type=run&format=csv&runId=${runId}`));
    const csv = await csvResponse.text();
    expect(csvResponse.status).toBe(200);
    expect(csvResponse.headers.get("content-type")).toContain("text/csv");
    expect(csv).toContain(SYNTHETIC_LABEL);
    expect(csv).toContain("money=USD; rates=decimal; month=1-based; confidence=decimal");
    expect(csv).toContain("nii_contribution");
    for (const recordType of ["run_metadata", "snapshot_product", "rate_sensitivity", "volume_sensitivity", "risk_factor", "factor_path", "assumption", "product_result", "portfolio_month", "attribution"]) {
      expect(csv).toContain(`"${recordType}"`);
    }
    expect(csv).toContain("migration_count");
    expect(csv).toContain("from_product_id");

    const jsonResponse = exportsApi.GET(request(`/api/exports?type=run&format=json&runId=${runId}`));
    const json = await jsonResponse.json();
    expect(json.data.output).toMatchObject({
      run: { id: runId },
      snapshot: {
        products: expect.any(Array),
        productAssumptions: expect.any(Array),
        rateSensitivities: expect.any(Array),
        volumeSensitivities: expect.any(Array),
        riskFactors: expect.any(Array),
      },
      confirmedFactorPaths: expect.any(Array),
      results: expect.any(Array),
      monthlyPortfolio: expect.any(Array),
      migrations: expect.any(Array),
      attribution: expect.any(Object),
    });

    const backtestResponse = exportsApi.GET(request("/api/exports?type=backtests&format=json"));
    const backtest = await backtestResponse.json();
    expect(backtest.disclaimer).toBe(SYNTHETIC_LABEL);
    expect(backtest.data).toHaveLength(2);
    expect(backtest.data.every((item: { directionalAccuracy: number }) => item.directionalAccuracy >= 0 && item.directionalAccuracy <= 1)).toBe(true);
  });

  it("rejects cross-origin mutation requests", async () => {
    const response = await runsApi.POST(new NextRequest("http://studio.test/api/runs", {
      method: "POST",
      body: JSON.stringify({ scenarioId: "rapid-easing", actor: "cross-origin" }),
      headers: {
        "Content-Type": "application/json",
        Host: "studio.test",
        Origin: "https://attacker.test",
      },
    }));
    expect(response.status).toBe(403);
  });
});
