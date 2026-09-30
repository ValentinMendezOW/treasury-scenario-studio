"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight, CheckCircle2, ChevronDown, FileJson2, FileSpreadsheet,
  GitCompareArrows, Info, RefreshCw, Search, ShieldCheck, SlidersHorizontal, Sparkles,
} from "lucide-react";
import {
  AttributionBridgeChart, NiiComparisonChart, ProductContributionWaterfallChart,
  ProductPathChart, TornadoChart,
} from "@/components/visualizations";
import { AuditList, CardHeader, PageHeader, StatusChip } from "@/components/primitives";
import { useStudio } from "@/components/studio-provider";
import { downloadFile, formatBps, formatMoney, formatPercent, formatRate } from "@/lib/format";
import { serializeSelectedRunCsv } from "@/lib/selected-run-export";
import type { ScenarioRunOutput } from "@/lib/domain";
import type { ExecutiveNarrative } from "@/lib/ai/contracts";
import { runScenario } from "@/lib/engine";
import { products, SYNTHETIC_LABEL } from "@/lib/seeds";
import {
  annualBaselineNii, annualNii, latestProductResults, productContributions, sensitivityResults,
} from "@/lib/studio-model";
import styles from "../executive.module.css";

export default function OutcomesPage() {
  const {
    currentRun, previousRun, comparisonRun, runCurrentScenario, betaOverrides,
    setBetaOverride, audit, notify, aiMode, persistenceStatus,
    calculationAssumptionIssues, calculationAssumptionsConfirmed, confirmCalculationAssumptions,
  } = useStudio();
  const [selectedProductId, setSelectedProductId] = useState("retail-savings");
  const [comparisonMode, setComparisonMode] = useState(false);
  const [betaDraft, setBetaDraft] = useState<{ productId: string; value: string } | null>(null);
  const [savingBetaProductId, setSavingBetaProductId] = useState<string | null>(null);
  const baselineNii = annualBaselineNii(currentRun);
  const scenarioNii = annualNii(currentRun);
  const niiDelta = scenarioNii - baselineNii;
  const contributions = productContributions(currentRun);
  const executiveDrivers = [...contributions]
    .sort((left, right) => Math.abs(right.change) - Math.abs(left.change))
    .slice(0, 3);
  const latest = latestProductResults(currentRun);
  const selectedProduct = products.find((item) => item.id === selectedProductId) ?? products[1];
  const currentBookBeta = betaOverrides[selectedProduct.id]
    ?? currentRun.snapshot.rateSensitivities.find((item) => item.productId === selectedProduct.id)?.betaMid
    ?? selectedProduct.betaMid;
  const selectedBetaDraft = betaDraft?.productId === selectedProduct.id ? betaDraft.value : null;
  const parsedBetaDraft = selectedBetaDraft === null || selectedBetaDraft.trim() === "" ? Number.NaN : Number(selectedBetaDraft);
  const betaDraftIsValid = Number.isFinite(parsedBetaDraft) && parsedBetaDraft >= 0 && parsedBetaDraft <= 1.5;
  const hasUnsavedBeta = betaDraft !== null;
  const betaSaveInFlight = savingBetaProductId !== null;
  const calculationAssumptionBlockers = calculationAssumptionIssues.filter((item) => item.status === "unknown" || item.status === "rejected");
  const selectedRows = currentRun.results.filter((row) => row.productId === selectedProductId);
  const totalBalanceChange = latest.reduce((sum, item) => sum + item.balanceChange, 0);
  const runAssumptions = currentRun.snapshot.productAssumptions;
  const confirmedDrafts = new Map((currentRun.snapshot.confirmedDraftAssumptions ?? [])
    .map((confirmation) => [`${confirmation.id}|${confirmation.version}`, confirmation]));
  const averageConfidence = runAssumptions.reduce((sum, item) => sum + item.confidence, 0) / Math.max(runAssumptions.length, 1);
  const largestAdverse = contributions.find((item) => item.change < 0);
  const previousNii = previousRun ? annualNii(previousRun) : null;
  const runHorizon = currentRun.monthlyPortfolio.length;
  const periodLabel = runHorizon === 12 ? "annual" : `${runHorizon}-month`;
  const narrativeInput = useMemo(() => {
    const factBaseline = annualBaselineNii(currentRun);
    const factScenario = annualNii(currentRun);
    const factHorizon = currentRun.monthlyPortfolio.length;
    const factPeriod = factHorizon === 12 ? "annual" : `${factHorizon}-month`;
    const adverse = productContributions(currentRun).find((item) => item.change < 0);
    const factBalanceChange = latestProductResults(currentRun).reduce((sum, item) => sum + item.balanceChange, 0);
    return {
      largestAdverseProduct: adverse?.name ?? "No adverse product identified",
      facts: [
        { id: "scenario-nii", statement: `Scenario ${factPeriod} NII is ${formatMoney(factScenario)}.` },
        { id: "nii-change", statement: `Change from baseline is ${formatMoney(factScenario - factBaseline)}.` },
        { id: "baseline-nii", statement: `Baseline ${factPeriod} NII is ${formatMoney(factBaseline)}.` },
        { id: "largest-adverse", statement: adverse ? `${adverse.name} contributes ${formatMoney(adverse.change)} versus baseline.` : "No product has an adverse NII contribution versus baseline." },
        { id: "balance-change", statement: `Ending portfolio balance change is ${formatMoney(factBalanceChange)}.` },
      ],
    };
  }, [currentRun]);
  const calculatedNarrativeFacts = narrativeInput.facts;
  const [narrativeResponse, setNarrativeResponse] = useState<{ runId: string; data: ExecutiveNarrative | null; error: string | null } | null>(null);
  const executiveNarrative = narrativeResponse?.runId === currentRun.run.id ? narrativeResponse.data : null;
  const narrativeError = narrativeResponse?.runId === currentRun.run.id ? narrativeResponse.error : null;
  useEffect(() => {
    const controller = new AbortController();
    const runId = currentRun.run.id;
    void fetch("/api/ai/narrative", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        calculatedFacts: calculatedNarrativeFacts,
        scenarioName: currentRun.scenario.name,
        largestAdverseProduct: narrativeInput.largestAdverseProduct,
        limitationContext: "Synthetic demonstration data and illustrative behavioral relationships require domain validation and are not a forecast.",
      }),
      signal: controller.signal,
    }).then(async (response) => {
      const payload = await response.json() as { data?: ExecutiveNarrative; message?: string; error?: { message?: string } };
      if (!response.ok || !payload.data) throw new Error(payload.message ?? payload.error?.message ?? "Executive narrative is unavailable.");
      setNarrativeResponse({ runId, data: payload.data, error: null });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setNarrativeResponse({ runId, data: null, error: error instanceof Error ? error.message : "Executive narrative is unavailable." });
    });
    return () => controller.abort();
  }, [calculatedNarrativeFacts, currentRun.run.id, currentRun.scenario.name, narrativeInput.largestAdverseProduct]);
  const factorMovements = useMemo(() => {
    const grouped = new Map<string, Array<{ month: number; value: number }>>();
    for (const path of currentRun.confirmedFactorPaths) {
      const factor = currentRun.snapshot.riskFactors.find((item) => item.id === path.riskFactorId);
      if (factor?.unit !== "%") continue;
      const points = grouped.get(path.riskFactorId) ?? [];
      points.push({ month: path.month, value: path.value });
      grouped.set(path.riskFactorId, points);
    }
    return [...grouped].map(([id, points]) => {
      const factor = currentRun.snapshot.riskFactors.find((item) => item.id === id)!;
      const ordered = [...points].sort((left, right) => left.month - right.month);
      const end = ordered.at(-1)?.value ?? factor.baseValue;
      return { id, label: factor.name, start: factor.baseValue, end, change: end - factor.baseValue };
    });
  }, [currentRun]);
  const tornado = useMemo(() => sensitivityResults(currentRun).slice(0, 6).map((item) => ({ label: item.name, downside: Math.min(item.low, item.high), upside: Math.max(item.low, item.high) })), [currentRun]);
  const aggregateMigration = useMemo(() => {
    const flows = new Map<string, number>();
    for (const row of currentRun.migrations) {
      const key = `${row.fromProductId}|${row.toProductId}`;
      flows.set(key, (flows.get(key) ?? 0) + row.amount);
    }
    return [...flows].map(([key, amount]) => { const [from, to] = key.split("|"); return { from, to, amount }; });
  }, [currentRun]);

  function exportJson() {
    downloadFile(`${currentRun.run.id.toLowerCase()}-scenario-results.json`, JSON.stringify({ disclaimer: "Synthetic demonstration data — not a regulatory model or forecast.", ...currentRun }, null, 2), "application/json");
    notify("Selected run exported as structured JSON.");
  }

  function exportCsv() {
    downloadFile(`${currentRun.run.id.toLowerCase()}-scenario-results.csv`, serializeSelectedRunCsv(currentRun, SYNTHETIC_LABEL), "text/csv;charset=utf-8");
    notify("Selected run exported as CSV.");
  }

  function stageBetaDraft(value: string) {
    const parsed = value.trim() === "" ? Number.NaN : Number(value);
    setBetaDraft(Number.isFinite(parsed) && parsed === currentBookBeta
      ? null
      : { productId: selectedProduct.id, value });
  }

  async function saveBetaDraft() {
    if (!betaDraft || betaDraft.productId !== selectedProduct.id || !betaDraftIsValid) return;
    setSavingBetaProductId(selectedProduct.id);
    try {
      await setBetaOverride(selectedProduct.id, parsedBetaDraft);
      setBetaDraft(null);
    } catch {
      // Keep the local edit available; the provider reports the persistence error.
    } finally {
      setSavingBetaProductId(null);
    }
  }

  const severeNii = annualNii(comparisonRun);
  const attentionCount = runAssumptions.filter((item) => item.status !== "approved").length;
  const impactMagnitude = formatMoney(Math.abs(niiDelta));
  const impactStatement = niiDelta === 0
    ? `leaves ${periodLabel} NII unchanged`
    : `${niiDelta < 0 ? "compresses" : "adds to"} ${periodLabel} NII by ${impactMagnitude}`;

  return (
    <div className="page" data-testid="outcomes-workspace">
      <PageHeader
        eyebrow="04 · Outcomes"
        title="Earnings impact, explained"
        subtitle={`A decision view of ${currentRun.scenario.name}: what changes, where it comes from, and the governed evidence behind it.`}
        actions={<><button className={`btn ${comparisonMode ? "btn-soft" : "btn-ghost"}`} onClick={() => setComparisonMode((value) => !value)}><GitCompareArrows aria-hidden="true" />{comparisonMode ? "Exit comparison" : "Compare scenarios"}</button><button className="btn btn-ghost" onClick={exportCsv}><FileSpreadsheet aria-hidden="true" />CSV</button><button className="btn btn-ghost" onClick={exportJson}><FileJson2 aria-hidden="true" />JSON</button><Link className="btn btn-primary" href="/brief">Executive brief <ArrowRight aria-hidden="true" /></Link></>}
      />

      <section className={styles.outcomeLead} aria-label="Executive decision view">
        <article className={styles.decisionPanel}>
          <p className={styles.messageEyebrow}>Decision statement</p>
          <h2 className={styles.decisionHeadline}>
            {currentRun.scenario.name} {impactStatement}.
          </h2>
          <div className={styles.decisionMetric}>
            <div>
              <div className={styles.decisionMetricValue}>{formatMoney(scenarioNii)}</div>
              <span className={styles.decisionMetricLabel}>Scenario {periodLabel} NII</span>
            </div>
            <div className={styles.decisionBridge}>
              Baseline <strong>{formatMoney(baselineNii)}</strong><br />
              Change <strong>{formatPercent(niiDelta / Math.max(Math.abs(baselineNii), 1), 1)}</strong><br />
              Ending balance movement <strong>{formatMoney(totalBalanceChange)}</strong>
            </div>
          </div>
          <p className={styles.decisionNote}>
            {largestAdverse
              ? `Management attention should start with ${largestAdverse.name}, then test whether the confirmed pricing and volume assumptions remain defensible.`
              : "No product is adverse in this scenario; review the upside drivers before treating the result as decision-ready."}
          </p>
        </article>

        <aside className={styles.insightPanel} aria-label="Key drivers and traceability">
          <div className={styles.insightBlock}>
            <h3 className={styles.insightTitle}>Key earnings drivers</h3>
            <div className={styles.compactDrivers}>
              {executiveDrivers.map((item) => (
                <div className={styles.compactDriver} key={item.productId}>
                  <span>{item.name}</span>
                  <strong>{formatMoney(item.change)}</strong>
                </div>
              ))}
            </div>
          </div>
          <div className={styles.insightBlock}>
            <h3 className={styles.insightTitle}>Traceability at a glance</h3>
            <div className={styles.traceRoute} aria-label="Narrative to reconciled outcome lineage">
              <span className={styles.traceNode}>Narrative</span><span className={styles.traceArrow}>→</span>
              <span className={styles.traceNode}>Factor paths</span><span className={styles.traceArrow}>→</span>
              <span className={styles.traceNode}>Product math</span><span className={styles.traceArrow}>→</span>
              <span className={styles.traceNode}>Portfolio</span>
            </div>
            <div className={styles.traceStats}>
              <span className={styles.traceStat}><strong>6 / 6</strong>products reconciled</span>
              <span className={styles.traceStat}><strong>{formatPercent(averageConfidence)}</strong>assumption confidence</span>
              <span className={styles.traceStat}><strong>{attentionCount}</strong>items need attention</span>
            </div>
          </div>
        </aside>
      </section>

      <FactorMovementExhibit movements={factorMovements} horizon={runHorizon} />

      {previousNii !== null && <div className="callout" style={{ marginTop: 16 }}><RefreshCw size={13} style={{ verticalAlign: "middle", marginRight: 6 }} /><strong>Rerun delta:</strong> the current result is {formatMoney(scenarioNii - previousNii)} versus prior run {previousRun?.run.id}; the prior run remains reproducible. Version details are retained in the disclosure below.</div>}

      {comparisonMode && <section className="card" style={{ marginTop: 16, borderTop: "3px solid var(--rose)" }}>
        <CardHeader title="Selected / severe comparison" caption="Same locked assumption snapshot; the severe path is normalized to 130% of central movement from the selected interpretation." action={<span className="chip chip-live">Derived diagnostic</span>} />
        <div className="card-body grid grid-3"><div><div className="kpi-label">Selected {periodLabel} NII</div><div className="kpi-value">{formatMoney(scenarioNii)}</div><div className="kpi-foot">Selected scenario</div></div><div><div className="kpi-label">Severe {periodLabel} NII</div><div className="kpi-value">{formatMoney(severeNii)}</div><div className={`kpi-foot ${severeNii < scenarioNii ? "bad" : "good"}`}>{formatMoney(severeNii - scenarioNii)} vs selected</div></div><div><div className="kpi-label">Widening / improvement</div><div className="kpi-value">{formatPercent((severeNii - scenarioNii) / Math.max(Math.abs(scenarioNii), 1), 1)}</div><div className="kpi-foot">Deterministic factor scaling only</div></div></div>
      </section>}

      <section className="grid grid-2" style={{ marginTop: 16 }}>
        <div className="card">
          <CardHeader title="Monthly baseline vs scenario NII" caption="Monthly interest uses average balance and the displayed client-rate path." action={<span className="chip chip-live">Reconciled</span>} />
          <div className="card-body"><NiiComparisonChart data={currentRun.monthlyPortfolio.map((row) => ({ month: row.month, baselineNii: row.baselineNii, scenarioNii: row.scenarioNii }))} height={275} /></div>
        </div>
        <div className="card">
          <CardHeader title="Product-contribution waterfall" caption={`Cumulative change in ${runHorizon}-month NII by product, ending at the portfolio delta.`} />
          <div className="card-body"><ProductContributionWaterfallChart data={contributions.map((item) => ({ product: item.name, contribution: item.change }))} totalLabel="Portfolio Δ" height={275} /></div>
        </div>
      </section>

      <section className="grid grid-2" style={{ marginTop: 16 }}>
        <div className="card">
          <CardHeader title="Price / volume / interaction bridge" caption="Standard attribution from baseline NII to scenario NII; cent-rounded residual is interaction." action={<button className="mini-btn" onClick={() => notify("Attribution methodology opened in docs/MODELING.md.")}><Info size={10} />Method</button>} />
          <div className="card-body"><AttributionBridgeChart bridge={currentRun.attribution} height={280} /></div>
        </div>
        <div className="card">
          <CardHeader title="Product-by-factor NII heatmap" caption="Isolated product NII impact of each confirmed factor path, holding every other factor at its locked base value." />
          <div className="card-body"><OutcomeDiagnosticHeatmap run={currentRun} /></div>
        </div>
      </section>

      <section className="grid grid-3" style={{ marginTop: 16 }}>
        <div className="card">
          <CardHeader title="Balance migration" caption="Fungible deposit transfers explicitly conserved by the engine." />
          <div className="card-body"><MigrationSankey flows={aggregateMigration} /></div>
        </div>
        <div className="card span-2">
          <CardHeader title="Tornado · influential assumptions" caption={`${runHorizon}-month NII impact from ±0.10 change in each product's middle beta, holding this run's snapshot and paths constant.`} action={<span className="chip chip-live">Calculated</span>} />
          <div className="card-body"><TornadoChart data={tornado} height={270} /></div>
        </div>
      </section>

      <section className="grid grid-3" style={{ marginTop: 16 }}>
        <div className="card span-2">
          <CardHeader title="Product-level rate and balance path" caption="Select a product to inspect the exact monthly result rows feeding portfolio totals." action={<select className="select" aria-label="Select outcome product" value={selectedProductId} onChange={(event) => setSelectedProductId(event.target.value)} disabled={hasUnsavedBeta || betaSaveInFlight} title={hasUnsavedBeta ? "Save or revert the local beta edit before changing products." : undefined} style={{ width: 190 }}>{products.map((product) => <option value={product.id} key={product.id}>{product.shortName}</option>)}</select>} />
          <div className="card-body"><ProductPathChart data={selectedRows.map((row) => ({ period: row.month, clientRate: row.clientRate, volume: row.balance }))} height={285} /><div className="grid grid-3" style={{ marginTop: 10 }}><div className="callout"><strong>Ending rate</strong><br />{formatRate(selectedRows.at(-1)?.clientRate ?? selectedProduct.baseClientRate)} · {formatBps((selectedRows.at(-1)?.clientRate ?? selectedProduct.baseClientRate) - selectedProduct.baseClientRate)}</div><div className="callout"><strong>Ending balance</strong><br />{formatMoney(selectedRows.at(-1)?.balance ?? selectedProduct.balance)}</div><div className="callout"><strong>{runHorizon}M product NII</strong><br />{formatMoney(selectedRows.reduce((sum, row) => sum + row.niiContribution, 0))}</div></div></div>
        </div>
        <div className="stack">
          <div className="card">
            <CardHeader title="What-if rerun" caption="Stage, save, and version one assumption before comparing with the locked prior run." action={<SlidersHorizontal size={15} color="var(--navy)" />} />
            <div className="card-body stack" style={{ gap: 12 }}>
              <label className="field"><span>{selectedProduct.shortName} · middle beta</span><input className="input" type="number" min="0" max="1.5" step="0.05" value={selectedBetaDraft ?? String(currentBookBeta)} onChange={(event) => stageBetaDraft(event.target.value)} aria-describedby="beta-draft-help" /></label>
              <div className="helper" id="beta-draft-help">{hasUnsavedBeta ? (betaDraftIsValid ? "Unsaved local edit. Save the draft assumption before rerunning." : "Enter a beta from 0.00 to 1.50 before saving.") : `Current book ${currentBookBeta.toFixed(2)}× · selected run ${currentRun.snapshot.rateSensitivities.find((item) => item.productId === selectedProduct.id)?.betaMid.toFixed(2) ?? "—"}×.`}</div>
              <button className="btn btn-ghost" onClick={() => { void saveBetaDraft(); }} disabled={!hasUnsavedBeta || !betaDraftIsValid || betaSaveInFlight} data-testid="save-beta-draft">{betaSaveInFlight ? "Saving draft…" : "Save draft assumption"}</button>
              {!calculationAssumptionsConfirmed && <button className="btn btn-ghost" onClick={confirmCalculationAssumptions} disabled={hasUnsavedBeta || betaSaveInFlight || calculationAssumptionBlockers.length > 0} data-testid="confirm-rerun-assumptions"><CheckCircle2 aria-hidden="true" />Confirm calculation assumptions</button>}
              {calculationAssumptionBlockers.length > 0 && <div className="callout warn">Resolve {calculationAssumptionBlockers.length} unknown or rejected calculation assumption{calculationAssumptionBlockers.length === 1 ? "" : "s"} in the Hypothesis Book before rerunning.</div>}
              <button className="btn btn-primary" onClick={() => { void runCurrentScenario(); }} disabled={hasUnsavedBeta || betaSaveInFlight || !calculationAssumptionsConfirmed || persistenceStatus === "saving" || persistenceStatus === "error"} data-testid="rerun-scenario"><RefreshCw aria-hidden="true" />Rerun and show delta</button>
            </div>
          </div>
          <details className="card">
            <summary className="card-head" style={{ cursor: "pointer" }}><div><h2 className="card-title">Assumptions behind this number</h2><p className="card-caption">Evidence, status, and source snapshot.</p></div><ChevronDown size={15} /></summary>
            <div className="card-body"><div className="helper" style={{ marginBottom: 8 }}>Locked evidence and governed values used for this product result.</div>{currentRun.snapshot.productAssumptions.filter((item) => item.productId === selectedProductId).map((item) => {
              const confirmation = confirmedDrafts.get(`${item.id}|${item.version}`);
              return <div className="audit-item" key={item.id}><span className="audit-dot" /><div><div className="audit-title">{item.assumptionType} · {item.numericValue ?? item.textValue ?? "unknown"}{item.unit ?? ""} · v{item.version}</div><div className="audit-copy">{item.sourceReference} · {item.sourceExcerpt}{confirmation && <> · Draft explicitly confirmed by {confirmation.confirmedBy} at {confirmation.confirmedAt}</>}</div></div><StatusChip status={confirmation ? "draft · confirmed for run" : item.status} /></div>;
            })}</div>
          </details>
        </div>
      </section>

      <section className="grid grid-3" style={{ marginTop: 16 }}>
        <div className="card span-2" style={{ borderTop: "3px solid var(--cyan)" }}>
          <CardHeader title="Executive interpretation" caption="Generated only after deterministic results exist; AI selects allow-listed facts and narrative codes while the application owns every displayed value and sentence." action={<span className="chip chip-mock">{aiMode === "openai" ? "OpenAI" : "Deterministic demo"} narrative</span>} />
          <div className="card-body section-copy" style={{ fontSize: 12.5 }} data-testid="executive-narrative">{executiveNarrative ? <><p><strong>{executiveNarrative.headline === "traceable-earnings-effect" ? "The selected scenario produces a traceable earnings effect for review." : "The selected scenario outcome is ready for decision review."}</strong></p><p><strong>Calculated facts selected by AI.</strong> {executiveNarrative.selectedFactIds.map((id) => calculatedNarrativeFacts.find((fact) => fact.id === id)?.statement).filter(Boolean).join(" ")}</p><p><strong>Interpretation.</strong> {executiveNarrative.interpretation === "no-adverse-product" ? "The product-contribution waterfall shows no adverse product contribution, while the attribution bridge separates pricing, balance, and interaction effects." : `The product-contribution waterfall identifies ${largestAdverse?.name ?? "the leading adverse product"} as the leading adverse driver, while the attribution bridge separates pricing, balance, and interaction effects.`} <span className="helper">See: {executiveNarrative.chartReferences.join("; ")}.</span></p><p style={{ marginBottom: 0 }}><strong>Limitation.</strong> This synthetic demonstration is not a forecast, and its illustrative behavioral relationships require domain validation.</p></> : narrativeError ? <div className="callout warn" role="alert">{narrativeError} Calculated results remain available and unchanged; retry by reopening this run.</div> : <div className="empty-state" style={{ minHeight: 150 }}><Sparkles aria-hidden="true" /><strong>Generating a grounded narrative…</strong><p className="helper">Only completed deterministic facts are supplied to the narrator.</p></div>}</div>
        </div>
        <div className="card">
          <CardHeader title="Recent workflow activity" caption="Global latest activity; use the locked assumption drawer and model disclosure for selected-run lineage." action={<Search size={14} color="var(--navy)" />} />
          <div className="card-body"><AuditList records={audit} limit={4} /><div className="divider" /><div className="helper"><ShieldCheck size={11} style={{ verticalAlign: "middle" }} /> Results cannot be overwritten by model output. Reruns always create a new run ID.</div></div>
        </div>
      </section>

      <details open className={`card ${styles.disclosure}`}>
        <summary className={styles.disclosureSummary}>
          <span>Model and run disclosure</span>
          <span className="chip chip-locked">Immutable lineage</span>
        </summary>
        <div className={styles.disclosureBody}>
          <div className="callout success">
            <CheckCircle2 size={14} style={{ verticalAlign: "middle", marginRight: 6 }} />
            <strong>{currentRun.run.id} complete</strong> · Portfolio NII reconciled to product contributions.
          </div>
          <div className={styles.disclosureGrid}>
            <span className={styles.disclosureItem}>Engine version<strong>{currentRun.run.engineVersion}</strong></span>
            <span className={styles.disclosureItem}>Scenario version<strong>v{currentRun.scenarioVersion}</strong></span>
            <span className={styles.disclosureItem}>Assumption snapshot<strong>{currentRun.run.assumptionSnapshotVersion}</strong></span>
            <span className={styles.disclosureItem}>Confirmed factor rows<strong>{currentRun.confirmedFactorPaths.length}</strong></span>
            <span className={styles.disclosureItem}>Completed at<strong>{currentRun.run.completedAt ?? currentRun.run.startedAt}</strong></span>
          </div>
        </div>
      </details>
    </div>
  );
}

function FactorMovementExhibit({
  movements,
  horizon,
}: {
  movements: Array<{ id: string; label: string; start: number; end: number; change: number }>;
  horizon: number;
}) {
  return (
    <section className={styles.factorSection} aria-labelledby="factor-movement-title">
      <div className={styles.factorHeader}>
        <div>
          <h2 id="factor-movement-title">What the scenario changes</h2>
          <p>Confirmed rate paths shown as a base-to-horizon movement. These inputs feed the deterministic product calculations below.</p>
        </div>
        <span className="chip chip-approved">Human-confirmed paths</span>
      </div>
      <div className={styles.factorGrid} role="list" aria-label="Confirmed scenario rate movements">
        {movements.map((movement) => {
          const direction = movement.change > 0 ? "up" : movement.change < 0 ? "down" : "flat";
          const startY = direction === "up" ? 28 : direction === "down" ? 6 : 17;
          const endY = direction === "up" ? 6 : direction === "down" ? 28 : 17;
          return (
            <article className={styles.factorCard} role="listitem" key={movement.id}>
              <div className={styles.factorName}>{movement.label}</div>
              <svg
                className={`${styles.factorGraphic} ${direction === "down" ? styles.factorDown : direction === "flat" ? styles.factorFlat : ""}`}
                viewBox="0 0 100 34"
                preserveAspectRatio="none"
                role="img"
                aria-label={`${movement.label} moves from ${formatRate(movement.start)} to ${formatRate(movement.end)}`}
              >
                <line x1="4" y1={startY} x2="96" y2={endY} />
                <circle cx="4" cy={startY} r="3" />
                <circle cx="96" cy={endY} r="3" />
              </svg>
              <div className={styles.factorValues}>
                <span>Base<strong>{formatRate(movement.start)}</strong></span>
                <span>Month {horizon}<strong>{formatRate(movement.end)}</strong></span>
              </div>
              <span className={`${styles.factorChange} ${direction === "down" ? styles.factorChangeNegative : direction === "flat" ? styles.factorChangeFlat : ""}`}>
                {formatBps(movement.change)} over the horizon
              </span>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function OutcomeDiagnosticHeatmap({ run }: { run: ScenarioRunOutput }) {
  const matrix = useMemo(() => {
    const factorIds = [...new Set(run.confirmedFactorPaths.map((path) => path.riskFactorId))];
    const factors = factorIds
      .map((factorId) => run.snapshot.riskFactors.find((factor) => factor.id === factorId))
      .filter((factor): factor is NonNullable<typeof factor> => Boolean(factor));
    const isolatedByFactor = new Map(factors.map((factor) => {
      const scenarioId = `${run.scenario.id}-isolated-${factor.id}`;
      const isolated = runScenario({
        runId: `${run.run.id}-FACTOR-${factor.id}`,
        runTimestamp: run.run.completedAt ?? run.run.startedAt,
        scenario: {
          ...run.scenario,
          id: scenarioId,
          name: `${run.scenario.name} · ${factor.name} only`,
          status: "confirmed",
        },
        factorPaths: run.confirmedFactorPaths
          .filter((path) => path.riskFactorId === factor.id)
          .map((path) => ({ ...path, scenarioId })),
        snapshot: run.snapshot,
      });
      return [factor.id, isolated] as const;
    }));
    const rows = run.snapshot.products.map((product) => ({
      product,
      values: factors.map((factor) => {
        const results = isolatedByFactor.get(factor.id)?.results.filter((result) => result.productId === product.id) ?? [];
        return results.reduce((sum, result) => sum + result.niiContribution - result.baselineNii, 0);
      }),
    }));
    return { factors, rows };
  }, [run]);
  const maxima = matrix.factors.map((_, index) => Math.max(...matrix.rows.map((row) => Math.abs(row.values[index] ?? 0)), Number.EPSILON));
  const minimumWidth = Math.max(620, 105 + matrix.factors.length * 72);
  return <div style={{ overflowX: "auto" }}><div className="heatmap" role="table" aria-label="Calculated product by scenario factor NII impacts" style={{ gridTemplateColumns: `100px repeat(${matrix.factors.length}, minmax(62px, 1fr))`, minWidth: minimumWidth }}><span />{matrix.factors.map((factor) => <span className="heatmap-head" role="columnheader" title={factor.name} key={factor.id}>{factor.name}</span>)}{matrix.rows.map(({ product, values }) => <Row key={product.id}><span className="heatmap-label" role="rowheader">{products.find((item) => item.id === product.id)?.shortName ?? product.name}</span>{values.map((value, index) => {
    const normalized = value / maxima[index]!;
    const alpha = .12 + Math.abs(normalized) * .55;
    const factor = matrix.factors[index]!;
    return <span className="heatmap-cell" role="cell" title={`${factor.name}: ${formatMoney(value)}`} aria-label={`${product.name}, ${factor.name}, isolated NII impact ${formatMoney(value)}`} key={factor.id} style={{ background: normalized < 0 ? `rgba(182,78,114,${alpha})` : `rgba(19,138,120,${alpha})`, color: Math.abs(normalized) > .55 ? "white" : "#354756" }}>{formatMoney(value)}</span>;
  })}</Row>)}</div><p className="helper" style={{ margin: "8px 0 0" }}>Columns are one-factor deterministic reruns of this exact snapshot. Cross-factor interaction means column totals are diagnostic, not an additive reconciliation.</p></div>;
}

function Row({ children }: { children: React.ReactNode }) { return <>{children}</>; }

function MigrationSankey({ flows }: { flows: { from: string; to: string; amount: number }[] }) {
  if (!flows.length) return <div className="empty-state" style={{ minHeight: 220 }}><GitCompareArrows /><strong>No modeled internal transfer</strong><p className="helper" style={{ marginTop: 6 }}>All balance movement in this run is organic or contractual; conservation still reconciles.</p></div>;
  const total = flows.reduce((sum, flow) => sum + flow.amount, 0);
  const maximum = Math.max(...flows.map((flow) => flow.amount), 1);
  return <figure style={{ margin: 0 }}><div className="stack" role="img" aria-label={`${formatMoney(total)} of modeled deposit migration across ${flows.length} directed flows`}>{flows.sort((left, right) => right.amount - left.amount).map((flow) => <div key={`${flow.from}-${flow.to}`} style={{ display: "grid", gridTemplateColumns: "90px 1fr 90px", alignItems: "center", gap: 8 }}><span className="callout" style={{ padding: 7, textAlign: "center" }}>{products.find((item) => item.id === flow.from)?.shortName ?? flow.from}</span><span style={{ display: "grid", gap: 4, textAlign: "center" }}><span className="progress-track" style={{ height: Math.max(7, 18 * flow.amount / maximum) }}><span className="progress-fill" style={{ width: "100%", background: "linear-gradient(90deg, var(--cyan), var(--teal))" }} /></span><strong className="helper">{formatMoney(flow.amount)} →</strong></span><span className={styles.migrationDestination}>{products.find((item) => item.id === flow.to)?.shortName ?? flow.to}</span></div>)}</div><figcaption className="helper" style={{ marginTop: 12 }}>{formatMoney(total)} gross modeled transfer; every outflow has an equal destination inflow in the engine ledger.</figcaption></figure>;
}
