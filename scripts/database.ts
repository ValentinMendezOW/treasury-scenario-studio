import Database from "better-sqlite3";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, extname, isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { backtestRateResponse, backtestVolumeResponse } from "../src/lib/engine/backtest";
import { runScenario } from "../src/lib/engine/scenario";
import { assumptions, history, products, riskFactors, scenarios } from "../src/lib/seeds";
import { buildFactorPaths, buildSnapshot } from "../src/lib/studio-model";

const DEFAULT_DATABASE_URL = "file:./data/treasury-scenario.db";
const SEED_TIME = "2026-09-01T12:00:00.000Z";
const RATE_SCALE = 1_000_000;
const MONEY_SCALE = 100;

type SqlValue = string | number | bigint | null;
type SqlRow = Record<string, SqlValue>;

export function resolveDatabasePath(databaseUrl = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL) {
  if (databaseUrl === ":memory:") return databaseUrl;
  if (!databaseUrl.startsWith("file:")) {
    throw new Error("This prototype supports SQLite DATABASE_URL values beginning with file: only.");
  }
  const value = databaseUrl.slice("file:".length);
  if (!value.trim()) throw new Error("DATABASE_URL must include a SQLite file path.");
  return isAbsolute(value) ? value : resolve(process.cwd(), value);
}

function openDatabase(databaseUrl?: string) {
  const databasePath = resolveDatabasePath(databaseUrl);
  if (databasePath !== ":memory:") mkdirSync(dirname(databasePath), { recursive: true });
  const sqlite = new Database(databasePath);
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("journal_mode = WAL");
  return sqlite;
}

function upsertRows(sqlite: Database.Database, table: string, rows: readonly SqlRow[], updateExisting = true) {
  if (rows.length === 0) return;
  const columns = Object.keys(rows[0]!);
  const quoted = columns.map((column) => `\"${column}\"`);
  const updates = columns
    .filter((column) => column !== "id" && column !== "product_id")
    .map((column) => `\"${column}\" = excluded.\"${column}\"`)
    .join(", ");
  const conflict = updateExisting ? `ON CONFLICT DO UPDATE SET ${updates}` : "ON CONFLICT DO NOTHING";
  const statement = sqlite.prepare(
    `INSERT INTO \"${table}\" (${quoted.join(", ")}) VALUES (${columns.map((column) => `@${column}`).join(", ")}) ${conflict}`,
  );
  for (const row of rows) statement.run(row);
}

export function migrateDatabase(databaseUrl?: string) {
  const sqlite = openDatabase(databaseUrl);
  try {
    migrate(drizzle(sqlite), { migrationsFolder: resolve(process.cwd(), "drizzle") });
  } finally {
    sqlite.close();
  }
}

export function seedDatabase(databaseUrl?: string) {
  const sqlite = openDatabase(databaseUrl);
  try {
    const seed = sqlite.transaction(() => {
      const initialScenario = scenarios[0]!;
      const initialRun = runScenario({
        runId: "RUN-0001",
        runTimestamp: SEED_TIME,
        scenario: {
          id: initialScenario.id,
          name: `${initialScenario.name} · Central`,
          narrative: initialScenario.narrative,
          horizonMonths: initialScenario.horizonMonths,
          status: "confirmed",
          createdAt: SEED_TIME,
          version: 1,
        },
        factorPaths: buildFactorPaths(initialScenario, "central").map((path) => ({
          ...path,
          scenarioId: initialScenario.id,
          value: Math.round(path.value * RATE_SCALE) / RATE_SCALE,
        })),
        snapshot: { ...buildSnapshot({}, "AS-3.2"), capturedAt: SEED_TIME },
      });
      upsertRows(sqlite, "risk_factors", riskFactors.map((factor) => ({
        id: factor.id,
        name: factor.name,
        unit: factor.unit,
        category: factor.category,
        base_value_micros: Math.round(factor.baseValue * RATE_SCALE),
        created_at: SEED_TIME,
        updated_at: SEED_TIME,
      })));

      upsertRows(sqlite, "products", products.map((product) => ({
        id: product.id,
        name: product.name,
        segment: product.segment,
        product_type: product.productType,
        asset_liability_type: product.side,
        currency: "USD",
        business_owner: product.owner,
        current_balance_cents: Math.round(product.balance * MONEY_SCALE),
        base_client_rate_micros: Math.round(product.baseClientRate * RATE_SCALE),
        reference_rate_id: product.referenceRateId,
        rate_type: product.id === "mortgages-fixed" ? "fixed" : product.rateType === "fixed" ? "administered" : product.rateType,
        active: 1,
        created_at: SEED_TIME,
        updated_at: SEED_TIME,
      })));

      upsertRows(sqlite, "rate_sensitivities", products.map((product) => {
        const baseFactor = riskFactors.find((factor) => factor.id === product.referenceRateId)?.baseValue ?? 0;
        const pricingMechanic = product.id === "mortgages-fixed" ? "fixed"
          : product.id === "heloc-floating" || product.id === "commercial-ci" ? "floating-fixed-margin"
            : product.id === "retail-term" ? "market-linked" : "administered";
        const margin = pricingMechanic === "floating-fixed-margin" || pricingMechanic === "market-linked"
          ? product.baseClientRate - baseFactor
          : product.pricingMechanic === "ftp-plus-margin" ? 0.08 : 0;
        return {
          product_id: product.id,
          pricing_mechanic: pricingMechanic,
          sensitive_component: product.pricingMechanic,
          lower_inflection_rate_micros: Math.round(product.lowerInflectionRate * RATE_SCALE),
          upper_inflection_rate_micros: Math.round(product.upperInflectionRate * RATE_SCALE),
          beta_low_micros: Math.round(product.betaLow * RATE_SCALE),
          beta_mid_micros: Math.round(product.betaMid * RATE_SCALE),
          beta_high_micros: Math.round(product.betaHigh * RATE_SCALE),
          rate_floor_micros: Math.round(product.floor * RATE_SCALE),
          rate_cap_micros: Math.round(product.cap * RATE_SCALE),
          lag_months: product.lagMonths,
          price_setter: product.priceSetter,
          commercial_margin_micros: Math.round(margin * RATE_SCALE),
          created_at: SEED_TIME,
          updated_at: SEED_TIME,
        };
      }));

      upsertRows(sqlite, "volume_sensitivities", products.map((product) => ({
        product_id: product.id,
        driver_factor_id: product.volumeDriverFactorId,
        elasticity: Math.abs(product.elasticity) * (product.volumeDriverFactorId === "prepayment-index" ? 1 : 22),
        direction: product.volumeDirection,
        lower_bound_multiplier: product.volumeMin,
        upper_bound_multiplier: product.volumeMax,
        adjustment_lag_months: product.volumeLagMonths,
        migration_destination_product_id: product.migrationDestination ?? null,
        migration_share: product.migrationShare ?? 0,
        created_at: SEED_TIME,
        updated_at: SEED_TIME,
      })));

      upsertRows(sqlite, "product_assumptions", assumptions.map((assumption) => ({
        id: `${assumption.id}-v${assumption.version}`,
        product_id: assumption.productId,
        assumption_type: assumption.field,
        numeric_value: String(assumption.value),
        text_value: null,
        unit: assumption.unit,
        confidence: assumption.confidence,
        status: assumption.status === "follow-up" ? "draft" : assumption.status,
        source_type: assumption.source.includes("interview") ? "interview" : assumption.source.includes("backtest") ? "historical" : "synthetic",
        source_reference: assumption.source,
        source_excerpt: assumption.evidence,
        review_comment: assumption.status === "follow-up" ? "Business-owner follow-up required." : null,
        created_by: "synthetic-seed",
        approved_by: assumption.status === "approved" ? "demo-reviewer" : null,
        effective_date: assumption.updatedAt,
        version: assumption.version,
        created_at: SEED_TIME,
        updated_at: SEED_TIME,
      })), false);

      upsertRows(sqlite, "scenarios", scenarios.map((scenario) => ({
        id: scenario.id,
        name: scenario.id === initialScenario.id ? initialRun.scenario.name : scenario.name,
        narrative: scenario.narrative,
        horizon_months: scenario.horizonMonths,
        status: "confirmed",
        created_at: SEED_TIME,
        version: 1,
      })));

      upsertRows(sqlite, "scenario_factor_paths", scenarios.flatMap((scenario) =>
        Object.entries(scenario.paths).flatMap(([riskFactorId, values]) => values.map((value, index) => ({
          id: `${scenario.id}-${riskFactorId}-${index + 1}`,
          scenario_id: scenario.id,
          risk_factor_id: riskFactorId,
          month: index + 1,
          value_micros: Math.round(value * RATE_SCALE),
          unit: riskFactors.find((factor) => factor.id === riskFactorId)?.unit ?? "index",
          source_sentence: scenario.sourceSentences[riskFactorId] ?? scenario.narrative,
          confidence: scenario.confidence,
          user_confirmed: 1,
        }))),
      ));

      upsertRows(sqlite, "scenario_runs", [{
        id: initialRun.run.id,
        scenario_id: initialRun.run.scenarioId,
        assumption_snapshot_version: initialRun.run.assumptionSnapshotVersion,
        assumption_snapshot_json: JSON.stringify(initialRun.snapshot),
        status: initialRun.run.status,
        started_at: initialRun.run.startedAt,
        completed_at: initialRun.run.completedAt,
        engine_version: initialRun.run.engineVersion,
        scenario_version: initialRun.scenarioVersion,
        confirmed_factor_paths_json: JSON.stringify(initialRun.confirmedFactorPaths),
        output_json: JSON.stringify(initialRun),
      }]);
      upsertRows(sqlite, "scenario_results", initialRun.results.map((result) => ({
        id: `${initialRun.run.id}-${result.productId}-${result.month}`,
        run_id: initialRun.run.id,
        product_id: result.productId,
        month: result.month,
        opening_balance_cents: Math.round(result.openingBalance * MONEY_SCALE),
        average_balance_cents: Math.round(result.averageBalance * MONEY_SCALE),
        balance_cents: Math.round(result.balance * MONEY_SCALE),
        client_rate_micros: Math.round(result.clientRate * RATE_SCALE),
        reference_rate_micros: Math.round(result.referenceRate * RATE_SCALE),
        interest_amount_cents: Math.round(result.interestAmount * MONEY_SCALE),
        nii_contribution_cents: Math.round(result.niiContribution * MONEY_SCALE),
        volume_change_cents: Math.round(result.volumeChange * MONEY_SCALE),
        price_effect_cents: Math.round(result.priceEffect * MONEY_SCALE),
        volume_effect_cents: Math.round(result.volumeEffect * MONEY_SCALE),
        interaction_effect_cents: Math.round(result.interactionEffect * MONEY_SCALE),
      })));

      const savingsProduct = initialRun.snapshot.products.find((product) => product.id === "retail-savings");
      const savingsRateSensitivity = initialRun.snapshot.rateSensitivities.find((sensitivity) => sensitivity.productId === "retail-savings");
      const savingsVolumeSensitivity = initialRun.snapshot.volumeSensitivities.find((sensitivity) => sensitivity.productId === "retail-savings");
      if (!savingsProduct || !savingsRateSensitivity || !savingsVolumeSensitivity) {
        throw new Error("Retail savings backtest inputs are missing from the seed snapshot.");
      }
      const rateReplay = backtestRateResponse(savingsProduct, savingsRateSensitivity, history.map((point) => ({
        date: `${point.month}-01`,
        referenceRate: point.policyRate,
        actualClientRate: point.savingsObservedRate,
      })));
      const balanceReplay = backtestVolumeResponse(history[0]!.savingsObservedBalance, savingsVolumeSensitivity, history.map((point, index) => ({
        date: `${point.month}-01`,
        offeredRate: rateReplay.points[index]?.predictedClientRate ?? point.savingsPredictedRate,
        comparisonRate: point.competitorRate,
        actualBalance: point.savingsObservedBalance,
      })));
      const rateMetrics = rateReplay.metrics;
      const balanceMetrics = balanceReplay.metrics;
      const startDate = `${history[0]!.month}-01`;
      const endDate = `${history.at(-1)!.month}-01`;
      upsertRows(sqlite, "backtests", [
        {
          id: "BT-SAV-RATE-36M",
          product_id: "retail-savings",
          start_date: startDate,
          end_date: endDate,
          assumption_version: 3,
          mae: rateMetrics.mae,
          rmse: rateMetrics.rmse,
          directional_accuracy: rateMetrics.directionalAccuracy,
          status: "reviewed",
          created_at: SEED_TIME,
          updated_at: SEED_TIME,
        },
        {
          id: "BT-SAV-BALANCE-36M",
          product_id: "retail-savings",
          start_date: startDate,
          end_date: endDate,
          assumption_version: 1,
          mae: balanceMetrics.mae,
          rmse: balanceMetrics.rmse,
          directional_accuracy: balanceMetrics.directionalAccuracy,
          status: "reviewed",
          created_at: SEED_TIME,
          updated_at: SEED_TIME,
        },
      ]);

      upsertRows(sqlite, "documents", [{
        id: "DOC-SAV-2026-Q3",
        file_name: "synthetic-deposit-pricing-policy.md",
        mime_type: "text/markdown",
        size: 642,
        processing_status: "processed",
        uploaded_at: SEED_TIME,
      }]);
      upsertRows(sqlite, "document_chunks", [{
        id: "DOC-SAV-2026-Q3-1",
        document_id: "DOC-SAV-2026-Q3",
        sequence: 1,
        page_or_section: "Deposit pricing policy",
        text: "Synthetic evidence: savings pricing follows the policy rate with a two-month lag and level-dependent pass-through.",
        searchable_text: "synthetic evidence savings pricing policy rate two month lag level dependent pass through",
      }]);
      upsertRows(sqlite, "interviews", [{
        id: "INT-002",
        product_id: "retail-savings",
        title: "Synthetic savings pricing interview",
        status: "completed",
        started_at: "2026-09-19T14:00:00.000Z",
        completed_at: "2026-09-19T14:24:00.000Z",
      }]);
      upsertRows(sqlite, "interview_messages", [
        {
          id: "INT-002-1",
          interview_id: "INT-002",
          role: "assistant",
          content: "Which reference rate best represents the savings pricing decision?",
          created_at: "2026-09-19T14:01:00.000Z",
        },
        {
          id: "INT-002-2",
          interview_id: "INT-002",
          role: "user",
          content: "Use the policy rate; pass-through changes above the upper inflection point.",
          created_at: "2026-09-19T14:03:00.000Z",
        },
      ]);

      upsertRows(sqlite, "audit_events", [
        {
          id: "AUDIT-SEED-001",
          entity_type: "database",
          entity_id: "synthetic-demo",
          action: "seeded",
          actor: "system",
          timestamp: SEED_TIME,
          before_json: null,
          after_json: JSON.stringify({ products: products.length, scenarios: scenarios.length, historyMonths: history.length }),
          reason: "Repeatable synthetic demonstration seed",
        },
        {
          id: "AUDIT-SEED-RUN-001",
          entity_type: "scenario_run",
          entity_id: initialRun.run.id,
          action: "completed",
          actor: "synthetic-seed",
          timestamp: SEED_TIME,
          before_json: null,
          after_json: JSON.stringify({ scenarioId: initialRun.run.scenarioId, snapshotVersion: initialRun.run.assumptionSnapshotVersion, engineVersion: initialRun.run.engineVersion }),
          reason: "Seeded reproducible baseline demonstration run",
        },
      ]);
    });
    seed();
  } finally {
    sqlite.close();
  }
}

export function resetDatabase(databaseUrl?: string) {
  const databasePath = resolveDatabasePath(databaseUrl);
  if (databasePath !== ":memory:") {
    const extension = extname(databasePath).toLowerCase();
    if (extension !== ".db" && extension !== ".sqlite") {
      throw new Error(`Refusing to reset a database without a .db or .sqlite extension: ${databasePath}`);
    }
    for (const target of [databasePath, `${databasePath}-shm`, `${databasePath}-wal`]) {
      rmSync(target, { force: true });
    }
  }
  migrateDatabase(databaseUrl);
  seedDatabase(databaseUrl);
}

async function main() {
  const command = process.argv[2];
  const databaseUrl = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
  if (command === "migrate") migrateDatabase(databaseUrl);
  else if (command === "seed") {
    migrateDatabase(databaseUrl);
    seedDatabase(databaseUrl);
  } else if (command === "reset") resetDatabase(databaseUrl);
  else throw new Error("Usage: tsx scripts/database.ts <migrate|seed|reset>");
  process.stdout.write(`Database ${command} complete at ${resolveDatabasePath(databaseUrl)}\n`);
}

const entryPoint = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (import.meta.url === entryPoint) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : "Database command failed"}\n`);
    process.exitCode = 1;
  });
}
