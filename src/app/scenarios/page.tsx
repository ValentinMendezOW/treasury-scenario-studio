"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bot, Check, ChevronRight, CircleAlert, GitCompareArrows, Lock,
  Play, Save, Scale, SlidersHorizontal, Sparkles, Unlock,
} from "lucide-react";
import { FactorPathChart, Sparkline } from "@/components/visualizations";
import { CardHeader, ConfidenceRing, PageHeader, StatusChip } from "@/components/primitives";
import { useStudio } from "@/components/studio-provider";
import { formatMoney, formatRate } from "@/lib/format";
import { products, riskFactors, scenarios } from "@/lib/seeds";
import { buildFactorPaths, buildSnapshot, optimizeBalanceSheet, type BalanceOptimizationResult, type OptimizationTarget, type ProductParameterOverrides } from "@/lib/studio-model";
import { factorPathProvenance } from "@/lib/scenario-provenance";

const factorColors: Record<string, string> = {
  "policy-rate": "#0a347a", sofr: "#159fd3", "prime-rate": "#138a78", "mortgage-rate": "#b7771a", "competitor-rate": "#b64e72", "prepayment-index": "#4d7f2a",
  "retail-savings-beta-multiplier": "#7b61a8", "retail-term-beta-multiplier": "#a26d3d",
};

const normalizedFactorId = (id: string) => ({
  policy_rate: "policy-rate",
  short_market_rate: "sofr",
  competitor_deposit_rate: "competitor-rate",
  mortgage_prepayment_multiplier: "prepayment-index",
}[id] ?? id.replaceAll("_", "-"));

export default function ScenarioStudioPage() {
  const router = useRouter();
  const {
    assumptions, scenarioId, setScenarioId, scenarioNarrative, setScenarioNarrative, scenarioInterpreted,
    interpretScenario, saveScenarioDraft, ambiguitiesAccepted, acceptAmbiguities, variant, setVariant,
    savedScenarioDrafts, activeScenarioDraftId, loadScenarioDraft,
    factorOverrides, factorPathEdits, setFactorPath, horizon, setHorizon, runCurrentScenario, notify,
    aiMode, aiBusy, aiError, scenarioInterpretation, persistenceStatus,
    calculationAssumptionIssues, calculationAssumptionsConfirmed, confirmCalculationAssumptions,
  } = useStudio();
  const [editMode, setEditMode] = useState(false);
  const [unlocked, setUnlocked] = useState<Set<string>>(new Set());
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [clarificationOpen, setClarificationOpen] = useState(false);
  const [clarificationMonths, setClarificationMonths] = useState("3");
  const [clarificationEndpoints, setClarificationEndpoints] = useState<Record<string, string>>({});
  const [workspace, setWorkspace] = useState<"builder" | "optimizer">("builder");
  const [optimizerScenarioIds, setOptimizerScenarioIds] = useState<string[]>(scenarios.map((item) => item.id));
  const [optimizationTarget, setOptimizationTarget] = useState<OptimizationTarget>("earnings");
  const [maxEveLossPercent, setMaxEveLossPercent] = useState("10");
  const [minAnnualNiiMillions, setMinAnnualNiiMillions] = useState("");
  const [maxHedgeNotional, setMaxHedgeNotional] = useState(2_000_000_000);
  const [optimizationError, setOptimizationError] = useState<string | null>(null);
  const [optimizationResult, setOptimizationResult] = useState<BalanceOptimizationResult | null>(null);
  const scenario = scenarios.find((item) => item.id === scenarioId) ?? scenarios[0];
  const persistenceUnsafe = persistenceStatus === "saving" || persistenceStatus === "error";
  const calculationBlockers = calculationAssumptionIssues.filter((item) => item.status === "unknown" || item.status === "rejected");
  const calculationDrafts = calculationAssumptionIssues.filter((item) => item.status === "draft" || item.status === "follow-up");
  const interpretationAmbiguities = scenarioInterpretation?.ambiguities.filter((item) => item.material).map((item) => item.description) ?? scenario.ambiguities;
  const affectedFactorIds = [...new Set(scenarioInterpretation?.ambiguities
    .filter((item) => item.material)
    .flatMap((item) => item.affectedRiskFactorIds.map(normalizedFactorId))
    ?? (interpretationAmbiguities.length ? ["competitor-rate"] : []))];
  const paths = (() => {
    const grouped: Record<string, number[]> = {};
    for (const path of buildFactorPaths(scenario, variant, factorOverrides, horizon)) {
      (grouped[path.riskFactorId] ??= []).push(path.value);
    }
    return grouped;
  })();
  const rateSeries = Object.entries(paths).filter(([id]) => riskFactors.find((factor) => factor.id === id)?.unit === "%").map(([id, values]) => ({ id, label: riskFactors.find((factor) => factor.id === id)?.name ?? id, color: factorColors[id] ?? "#607080", points: values.map((value, index) => ({ period: index + 1, value })) }));
  const optimizerOverrides = useMemo<ProductParameterOverrides>(() => Object.fromEntries(products.map((product) => {
    const fieldValue = (field: string, fallback: number) => assumptions.find((item) => item.productId === product.id && item.field === field)?.value ?? fallback;
    return [product.id, {
      betaMid: fieldValue("Middle beta", product.betaMid),
      repricingLagMonths: fieldValue("Repricing lag", product.lagMonths),
      rateFloor: fieldValue("Rate floor", product.floor),
      volumeElasticity: fieldValue("Volume elasticity", product.elasticity),
    }];
  })), [assumptions]);
  const optimizerSnapshot = useMemo(() => buildSnapshot({}, undefined, optimizerOverrides), [optimizerOverrides]);
  const optimizerInputsValid = optimizationTarget === "earnings"
    ? maxEveLossPercent.trim() !== "" && Number.isFinite(Number(maxEveLossPercent)) && Number(maxEveLossPercent) >= 0 && Number(maxEveLossPercent) <= 100
    : minAnnualNiiMillions === "" || (Number.isFinite(Number(minAnnualNiiMillions)) && Number(minAnnualNiiMillions) >= 0);

  function updateEndPoint(factorId: string, rawValue: string) {
    const end = Number(rawValue) / 100;
    if (!Number.isFinite(end)) return;
    const current = paths[factorId] ?? [];
    const start = current[0] ?? end;
    setFactorPath(factorId, toCentralPath(factorId, Array.from({ length: horizon }, (_, index) => start + (end - start) * ((index + 1) / horizon))));
  }

  function toCentralPath(factorId: string, displayed: number[]) {
    const base = riskFactors.find((factor) => factor.id === factorId)?.baseValue ?? displayed[0] ?? 0;
    const multiplier = variant === "mild" ? .7 : variant === "severe" ? 1.3 : 1;
    return displayed.map((value) => base + (value - base) / multiplier);
  }

  async function run() {
    try {
      await runCurrentScenario();
      router.push("/outcomes");
    } catch {
      // The provider preserves the current run and displays the actionable error.
    }
  }

  async function saveDraft() {
    try {
      await saveScenarioDraft();
      setSavedAt("just now");
    } catch {
      // The provider reports the persistence failure without discarding the draft.
    }
  }

  function confirmClarification() {
    for (const factorId of affectedFactorIds) {
      const current = paths[factorId];
      const factor = riskFactors.find((item) => item.id === factorId);
      if (!current?.length || !factor) continue;
      const moveMonths = Math.min(Number(clarificationMonths), horizon);
      const start = current[0]!;
      const rawEndpoint = Number(clarificationEndpoints[factorId] ?? (factor.unit === "%" ? (current.at(-1)! * 100) : current.at(-1)!));
      const end = factor.unit === "%" ? rawEndpoint / 100 : rawEndpoint;
      if (!Number.isFinite(end)) continue;
      const adjusted = Array.from({ length: horizon }, (_, index) => index < moveMonths
        ? start + (end - start) * ((index + 1) / Math.max(moveMonths, 1))
        : end);
      setFactorPath(factorId, toCentralPath(factorId, adjusted));
    }
    acceptAmbiguities();
    setClarificationOpen(false);
    notify(`Clarified endpoint and ${clarificationMonths}-month timing applied to ${affectedFactorIds.length} flagged factor path(s).`);
  }

  function variantEndpoint(selectedVariant: "mild" | "central" | "severe") {
    return buildFactorPaths(scenario, selectedVariant, factorOverrides, horizon)
      .filter((path) => path.riskFactorId === "policy-rate")
      .at(-1)?.value ?? .0525;
  }

  function toggleOptimizationScenario(id: string) {
    setOptimizerScenarioIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
    setOptimizationResult(null);
  }

  function runOptimizer() {
    setOptimizationError(null);
    if (!calculationAssumptionsConfirmed) {
      setOptimizationError("Confirm current calculation assumptions before evaluating hedges.");
      return;
    }
    try {
      const result = optimizeBalanceSheet({
        snapshot: optimizerSnapshot,
        scenarioIds: optimizerScenarioIds,
        target: optimizationTarget,
        maxEveLossPercent: Number(maxEveLossPercent),
        minAnnualNii: minAnnualNiiMillions === "" ? undefined : Number(minAnnualNiiMillions) * 1_000_000,
        maxHedgeNotional,
      });
      setOptimizationResult(result);
      notify(result.status === "feasible" ? `Evaluated hedge strategies across ${optimizerScenarioIds.length} scenarios. Treasury review is required.` : "No hedge strategy meets the selected constraint. Review the limit or hedge capacity.");
    } catch (error) {
      setOptimizationError(error instanceof Error ? error.message : "Unable to evaluate hedge strategies. Review the inputs and try again.");
    }
  }

  return (
    <div className="page" data-testid="scenario-studio">
      <PageHeader
        eyebrow="03 · Scenario Studio"
        title={workspace === "builder" ? "Translate narrative into explicit factor paths" : "Optimize hedging across scenarios"}
        subtitle={workspace === "builder" ? "The Scenario Translator separates interpretation from calculation. Review each model-inferred path, resolve material ambiguity, and only then run the deterministic engine." : "Choose earnings or economic value as the main target, set a limit on the other, and compare treasury hedge strategies across scenarios."}
        actions={workspace === "builder" ? <><button className="btn btn-ghost" onClick={() => { void saveDraft(); }} disabled={persistenceUnsafe}><Save aria-hidden="true" />{savedAt ? `Saved ${savedAt}` : "Save draft"}</button><button className="btn btn-rose" onClick={() => { void run(); }} disabled={!scenarioInterpreted || !ambiguitiesAccepted || !calculationAssumptionsConfirmed || aiBusy === "scenario" || persistenceUnsafe} data-testid="run-scenario"><Play aria-hidden="true" />Run scenario</button></> : <button className="btn btn-primary" onClick={runOptimizer} disabled={!optimizerInputsValid || optimizerScenarioIds.length < 2 || !calculationAssumptionsConfirmed || persistenceUnsafe} data-testid="run-optimizer"><Scale aria-hidden="true" />Run optimizer</button>}
      />

      <div className="workspace-tabs" role="tablist" aria-label="Scenario Studio workspace">
        <button role="tab" aria-selected={workspace === "builder"} className={workspace === "builder" ? "active" : ""} onClick={() => setWorkspace("builder")}>Scenario builder</button>
        <button role="tab" aria-selected={workspace === "optimizer"} className={workspace === "optimizer" ? "active" : ""} onClick={() => setWorkspace("optimizer")} data-testid="optimizer-tab">Balance-sheet optimizer</button>
      </div>

      {workspace === "builder" && <>
      <section className="card" style={{ borderTop: "3px solid var(--rose)", marginBottom: 16 }}>
        <CardHeader title="Executive scenario narrative" caption="Plain language stays visible beside every inferred numerical path." action={<span className="chip chip-mock">{aiMode === "openai" ? "OpenAI" : "Deterministic demo"} translator</span>} />
        <div className="card-body">
          {savedScenarioDrafts.length > 0 && <label className="field" style={{ marginBottom: 12 }}><span>Resume saved draft</span><select className="select" aria-label="Resume saved scenario draft" value={activeScenarioDraftId ?? ""} onChange={(event) => { if (event.target.value) loadScenarioDraft(event.target.value); }}><option value="">Choose a persisted draft…</option>{savedScenarioDrafts.map((draft) => <option value={draft.id} key={draft.id}>{draft.name} · {draft.createdAt.slice(0, 10)}</option>)}</select></label>}
          <label className="field"><span className="chart-summary">Scenario narrative</span><textarea className="textarea narrative-input" value={scenarioNarrative} onChange={(event) => setScenarioNarrative(event.target.value)} data-testid="scenario-narrative" /></label>
          <div style={{ marginTop: 12, display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <div style={{ display: "flex", gap: 7, alignItems: "center", flexWrap: "wrap" }}><span className="helper">Compare with seeded:</span>{scenarios.map((item) => <button key={item.id} className={`mini-btn ${scenarioId === item.id ? "accept" : ""}`} onClick={() => setScenarioId(item.id)}>{item.name}</button>)}</div>
            <button className="btn btn-primary" onClick={interpretScenario} disabled={aiBusy === "scenario"} data-testid="interpret-scenario"><Sparkles aria-hidden="true" />{aiBusy === "scenario" ? "Interpreting…" : "Interpret with AI"}</button>
          </div>
          {aiError && <div className="callout warn" role="alert" style={{ marginTop: 10 }}>{aiError} Your narrative remains available for retry or direct editing.</div>}
          {persistenceStatus === "error" && <div className="callout warn" role="alert" style={{ marginTop: 10 }}>A governed change did not save. Refresh to reload persisted state before running a scenario.</div>}
        </div>
      </section>

      {scenarioInterpreted && <>
        <section className="grid grid-3" style={{ marginBottom: 16 }}>
          <div className="card span-2">
            <CardHeader title="Structured interpretation" caption={scenarioInterpretation?.conciseSummary ?? scenario.summary} action={<div style={{ display: "flex", alignItems: "center", gap: 8 }}><ConfidenceRing value={scenarioInterpretation?.overallConfidence ?? scenario.confidence} /><StatusChip status={ambiguitiesAccepted ? "approved" : "follow-up"} /></div>} />
            <div className="card-body"><FactorPathChart series={rateSeries} height={285} /><div className="callout rose" style={{ marginTop: 10 }}><strong>Traceability:</strong> click a factor card to inspect the sentence and rationale behind its movement. No factor is calculated by the language model.</div></div>
          </div>
          <div className="card">
            <CardHeader title="Material ambiguity" caption="Calculation is gated until this is resolved." action={<CircleAlert size={15} color="var(--amber)" />} />
            <div className="card-body">
              {interpretationAmbiguities.length ? interpretationAmbiguities.map((item) => <div className="callout warn" key={item} style={{ marginBottom: 10 }}>{item}</div>) : <div className="callout success"><Check size={13} /> No material ambiguity detected in this interpretation.</div>}
              <div className="stack" style={{ gap: 7, marginTop: 12 }}><button className="btn btn-primary" onClick={acceptAmbiguities}><Check aria-hidden="true" />Confirm all current paths</button><button className="btn btn-ghost" onClick={() => setClarificationOpen((value) => !value)} aria-expanded={clarificationOpen}><Bot aria-hidden="true" />Answer questions</button><button className="btn btn-ghost" onClick={() => setEditMode(true)}><SlidersHorizontal aria-hidden="true" />Edit factor paths directly</button></div>
              {clarificationOpen && <div className="callout" style={{ marginTop: 10 }}><p className="helper" style={{ marginTop: 0 }}>{scenarioInterpretation?.clarificationQuestions[0] ?? "Confirm the endpoint and timing for each flagged factor."}</p>{affectedFactorIds.map((factorId) => { const factor = riskFactors.find((item) => item.id === factorId); const current = paths[factorId]; if (!factor || !current?.length) return null; const isRate = factor.unit === "%"; return <label className="field" key={factorId}><span>{factor.name} endpoint ({isRate ? "%" : factor.unit})</span><input className="input" type="number" step={isRate ? "0.05" : "0.05"} value={clarificationEndpoints[factorId] ?? (isRate ? ((current.at(-1) ?? factor.baseValue) * 100).toFixed(2) : (current.at(-1) ?? factor.baseValue).toFixed(2))} onChange={(event) => setClarificationEndpoints((values) => ({ ...values, [factorId]: event.target.value }))} /></label>; })}<label className="field"><span>Reach each confirmed endpoint over</span><select className="select" value={clarificationMonths} onChange={(event) => setClarificationMonths(event.target.value)}><option value="2">2 months</option><option value="3">3 months</option><option value="6">6 months</option><option value="12">12 months</option></select></label><button className="mini-btn accept" style={{ marginTop: 8 }} onClick={confirmClarification}><Check size={10} />Apply answers and confirm</button></div>}
              {ambiguitiesAccepted && <p className="helper" style={{ marginTop: 10, color: "var(--green)" }}>✓ Interpretation explicitly confirmed; the next saved draft or run retains this decision.</p>}
              <div className="divider" />
              <div className="kpi-label">Calculation-assumption gate</div>
              {calculationBlockers.length > 0 && <div className="callout warn" style={{ marginTop: 8 }}><strong>{calculationBlockers.length} unresolved material assumption{calculationBlockers.length === 1 ? "" : "s"}</strong><br />Unknown or rejected values cannot silently fall back to model seeds. <Link href="/hypotheses">Resolve them in the Hypothesis Book.</Link></div>}
              {calculationBlockers.length === 0 && calculationDrafts.length > 0 && <div className="callout" style={{ marginTop: 8 }}><strong>{calculationDrafts.length} draft calculation assumption{calculationDrafts.length === 1 ? "" : "s"}</strong><br />Their exact persisted IDs and versions must be explicitly confirmed for the immutable run snapshot.</div>}
              {calculationAssumptionIssues.length === 0 && <div className="callout success" style={{ marginTop: 8 }}><Check size={13} /> All calculation assumptions are approved.</div>}
              {calculationAssumptionIssues.length > 0 && <button className="btn btn-ghost" style={{ marginTop: 8 }} onClick={confirmCalculationAssumptions} disabled={calculationBlockers.length > 0} data-testid="confirm-calculation-assumptions"><Check aria-hidden="true" />Confirm current calculation assumptions</button>}
              {calculationAssumptionsConfirmed && <p className="helper" style={{ marginTop: 8, color: "var(--green)" }}>✓ Approved values and explicitly confirmed draft versions are ready for snapshotting.</p>}
            </div>
          </div>
        </section>

        <section className="card" style={{ marginBottom: 16 }}>
          <CardHeader title="Scenario variants" caption="All variants preserve the narrative logic and scale movement around current factor levels." action={<span className="helper"><GitCompareArrows size={11} style={{ verticalAlign: "middle" }} /> Compare before run</span>} />
          <div className="card-body scenario-grid">
            <button className={`variant ${variant === "mild" ? "selected" : ""}`} onClick={() => setVariant("mild")}><div className="variant-title">Mild</div><p className="variant-copy">70% of central movement with the same monthly timing.</p><div className="helper">Policy endpoint {formatRate(variantEndpoint("mild"))}</div></button>
            <button className={`variant ${variant === "central" ? "selected" : ""}`} onClick={() => setVariant("central")}><div className="variant-title">Central · suggested</div><p className="variant-copy">Literal interpretation with reviewed persistence assumptions.</p><div className="helper">Policy endpoint {formatRate(variantEndpoint("central"))}</div></button>
            <button className={`variant ${variant === "severe" ? "selected" : ""}`} onClick={() => setVariant("severe")}><div className="variant-title">Severe</div><p className="variant-copy">130% of central movement with the same monthly timing.</p><div className="helper">Policy endpoint {formatRate(variantEndpoint("severe"))}</div></button>
          </div>
        </section>

        <section className="grid grid-3">
          <div className="card span-2">
            <CardHeader title="Factor objects" caption="Monthly values, source sentence, confidence, and confirmation state." action={<button className="btn btn-ghost" onClick={() => setEditMode((value) => !value)}>{editMode ? <Lock aria-hidden="true" /> : <Unlock aria-hidden="true" />}{editMode ? "Finish editing" : "Unlock editor"}</button>} />
            <div className="card-body grid grid-2">
              {Object.entries(paths).map(([factorId, values]) => {
                const factor = riskFactors.find((item) => item.id === factorId)!;
                const isRate = factor.unit === "%";
                const isUnlocked = editMode || unlocked.has(factorId);
                const interpreted = scenarioInterpretation?.factorPaths.find((item) => normalizedFactorId(item.riskFactorId) === factorId);
                const manualEdit = factorPathEdits[factorId];
                const originalSource = interpreted?.sourceSentence ?? (scenarioId === "custom"
                  ? `No movement inferred for ${factorId}; held at base.`
                  : scenario.sourceSentences[factorId] ?? scenario.narrative);
                const provenance = factorPathProvenance(
                  originalSource,
                  interpreted?.confidence ?? scenario.confidence,
                  manualEdit,
                );
                return <div className="factor-card" key={factorId} data-testid={`factor-${factorId}`}><div className="factor-head"><div><div className="factor-title">{factor.name}</div><div className="helper">Current {isRate ? formatRate(factor.baseValue) : factor.baseValue.toFixed(2)} → {isRate ? formatRate(values.at(-1) ?? 0) : (values.at(-1) ?? 0).toFixed(2)}</div></div><button className="mini-btn" aria-label={`${isUnlocked ? "Lock" : "Unlock"} ${factor.name}`} onClick={() => setUnlocked((current) => { const next = new Set(current); if (next.has(factorId)) next.delete(factorId); else next.add(factorId); return next; })}>{isUnlocked ? <Unlock size={11} /> : <Lock size={11} />}</button></div><Sparkline label={`${factor.name} monthly path`} color={factorColors[factorId] ?? "#607080"} data={values.map((value, index) => ({ label: index + 1, value }))} valueFormatter={isRate ? formatRate : (value) => value.toFixed(2)} />{isUnlocked && <label className="field" style={{ marginTop: 8 }}><span>Month {horizon} endpoint ({isRate ? "%" : factor.unit})</span><input className="input" type="number" step="0.05" value={isRate ? ((values.at(-1) ?? 0) * 100).toFixed(2) : (values.at(-1) ?? 0).toFixed(2)} onChange={(event) => isRate ? updateEndPoint(factorId, event.target.value) : setFactorPath(factorId, toCentralPath(factorId, values.map((value, index) => index === values.length - 1 ? Number(event.target.value) : value)))} /></label>}<div className="factor-source">“{provenance.sourceSentence}”</div>{manualEdit && <div className="callout" data-testid={`factor-edit-${factorId}`} style={{ marginTop: 7 }}><strong>Manual override</strong><br />{manualEdit.actor} · {manualEdit.editedAt.slice(0, 19).replace("T", " ")} UTC</div>}{interpreted && <div className="helper" style={{ marginTop: 5 }}>{interpreted.interpretationRationale}</div>}<div style={{ marginTop: 7, display: "flex", justifyContent: "space-between" }}><span className="helper">{Math.round(provenance.confidence * 100)}% confidence</span><span className={`chip ${ambiguitiesAccepted ? "chip-approved" : "chip-follow-up"}`}>{ambiguitiesAccepted ? "Confirmed" : "Needs confirmation"}</span></div></div>;
              })}
            </div>
          </div>
          <div className="stack">
            <div className="card">
              <CardHeader title="Run controls" caption="The deterministic engine owns every financial result." />
              <div className="card-body stack" style={{ gap: 12 }}>
                <label className="field"><span>Forecast horizon</span><select className="select" value={horizon} onChange={(event) => setHorizon(Number(event.target.value))}><option value={6}>6 months</option><option value={12}>12 months</option><option value={18}>18 months</option></select></label>
                <div className="callout"><strong>Assumption snapshot</strong><br />The current reviewed book is captured immutably when the run starts; historical snapshots are compared from Outcomes.</div>
                <div className="callout"><strong>Pre-run gate</strong><br />{ambiguitiesAccepted && calculationAssumptionsConfirmed ? "Factor paths and calculation assumptions explicitly confirmed." : "Complete both confirmation gates above."}</div>
                <button className="btn btn-rose" onClick={() => { void run(); }} disabled={!scenarioInterpreted || !ambiguitiesAccepted || !calculationAssumptionsConfirmed || aiBusy === "scenario" || persistenceUnsafe}><Play aria-hidden="true" />Run across six products</button>
              </div>
            </div>
            <div className="card">
              <CardHeader title="Interpretation audit" caption="What the AI included—and excluded." />
              <div className="card-body audit-list"><div className="audit-item"><span className="audit-dot" /><div><div className="audit-title">{Object.keys(paths).length} factor paths created</div><div className="audit-copy">Inferred movements cite the narrative; uninferred factors are explicitly held flat.</div></div></div><div className="audit-item"><span className="audit-dot" /><div><div className="audit-title">{scenarioInterpretation?.excludedNarrativeItems.length ? `${scenarioInterpretation.excludedNarrativeItems.length} narrative item(s) excluded` : "No unsupported variables introduced"}</div><div className="audit-copy">{scenarioInterpretation?.excludedNarrativeItems[0]?.reason ?? "Only allow-listed factors shown in the structured interpretation enter the run."}</div></div></div><div className="audit-item"><span className="audit-dot" /><div><div className="audit-title">Numerical calculation not started</div><div className="audit-copy">Engine waits for the explicit run action.</div></div></div></div>
            </div>
          </div>
        </section>
      </>}
      {!scenarioInterpreted && <div className="card empty-state"><Sparkles /><h2 className="section-title">{aiBusy === "scenario" ? "Interpreting the scenario…" : "Interpret the narrative to continue"}</h2><p>The translator will propose reviewable factor paths and material clarifying questions.</p>{aiBusy !== "scenario" && <button className="btn btn-primary" onClick={interpretScenario}>Create interpretation <ChevronRight /></button>}</div>}
      </>}

      {workspace === "optimizer" && <section className="grid grid-3" data-testid="balance-sheet-optimizer">
        <div className="card">
          <CardHeader title="Hedging objective and limits" caption="Compare fixed/floating swaps in short, medium, and long maturity buckets." action={<span className="chip chip-live">Deterministic search</span>} />
          <div className="card-body stack" style={{ gap: 15 }}>
            <fieldset className="optimizer-scenarios"><legend>Scenarios ({optimizerScenarioIds.length} selected)</legend>{scenarios.map((item) => <label key={item.id}><input type="checkbox" checked={optimizerScenarioIds.includes(item.id)} onChange={() => toggleOptimizationScenario(item.id)} /><span><strong>{item.name}</strong><small>{item.summary}</small></span></label>)}</fieldset>
            {optimizerScenarioIds.length < 2 && <div className="callout warn" role="alert">Select at least two scenarios to optimize across a range of conditions.</div>}
            <label className="field"><span>Main target</span><select className="select" value={optimizationTarget} onChange={(event) => { setOptimizationTarget(event.target.value as OptimizationTarget); setOptimizationResult(null); setOptimizationError(null); }}><option value="earnings">Earnings — maximize worst-case annual NII</option><option value="value">Value — minimize worst-case EVE loss</option></select></label>
            {optimizationTarget === "earnings" ? <label className="field"><span>Maximum EVE loss (% of Tier 1 capital)</span><input className="input" type="number" min="0" max="100" step="0.5" value={maxEveLossPercent} onChange={(event) => { setMaxEveLossPercent(event.target.value); setOptimizationResult(null); }} /><small className="helper">Limit applies in every selected scenario. 10% is your illustrative risk tolerance, not a regulatory threshold.</small></label> : <label className="field"><span>Minimum annual NII (USD millions)</span><input className="input" type="number" min="0" step="1" placeholder="Current worst-case NII" value={minAnnualNiiMillions} onChange={(event) => { setMinAnnualNiiMillions(event.target.value); setOptimizationResult(null); }} /><small className="helper">Leave blank to preserve current worst-case NII. The floor applies in every selected scenario.</small></label>}
            <label className="field"><span>Maximum gross hedge notional</span><select className="select" value={maxHedgeNotional} onChange={(event) => { setMaxHedgeNotional(Number(event.target.value)); setOptimizationResult(null); }}><option value={500_000_000}>USD 500 million</option><option value={1_000_000_000}>USD 1 billion</option><option value={2_000_000_000}>USD 2 billion</option></select></label>
            {!optimizerInputsValid && <div className="callout warn" role="alert">Enter a valid risk limit or NII floor before evaluating.</div>}
            {calculationBlockers.length > 0 && <div className="callout warn"><strong>Optimizer blocked.</strong><br />Resolve unknown or rejected engine-active assumptions in the <Link href="/hypotheses">Hypothesis Book</Link>.</div>}
            {calculationBlockers.length === 0 && calculationDrafts.length > 0 && <div className="callout"><strong>Confirm calculation inputs.</strong><br />{calculationDrafts.length} draft or follow-up assumption versions require explicit confirmation before evaluating hedges.<button className="btn btn-ghost" style={{ marginTop: 10 }} onClick={confirmCalculationAssumptions} disabled={calculationAssumptionsConfirmed} data-testid="confirm-calculation-assumptions"><Check aria-hidden="true" />{calculationAssumptionsConfirmed ? "Calculation assumptions confirmed" : "Confirm current calculation assumptions"}</button></div>}
            <button className="btn btn-primary" onClick={runOptimizer} disabled={!optimizerInputsValid || optimizerScenarioIds.length < 2 || !calculationAssumptionsConfirmed || persistenceUnsafe}><Scale aria-hidden="true" />Evaluate hedge strategies</button>
            {optimizationError && <div className="callout warn" role="alert">{optimizationError}</div>}
            <p className="helper">NII covers 12 months. Economic value of equity (EVE) uses discounted cash flows to assumed maturity. Portfolio balances stay fixed for the hedge search.</p>
            <p className="helper">The current reviewed snapshot and selected seeded central paths supply the model inputs. A proposal never executes a hedge.</p>
          </div>
        </div>
        <div className="card span-2">
          <CardHeader title="Treasury hedge proposal" caption="Compare earnings and value impact before a treasury reviewer approves a strategy." action={optimizationResult ? <span className={`chip ${optimizationResult.status === "feasible" ? "chip-follow-up" : "chip-rejected"}`}>{optimizationResult.status === "feasible" ? "Proposal only" : "No feasible strategy"}</span> : undefined} />
          {!optimizationResult ? <div className="empty-state"><Scale /><h2 className="section-title">Ready to evaluate {optimizerScenarioIds.length} scenarios</h2><p>Choose the main target and the constraint on the other metric, then compare hedge changes across maturity buckets.</p></div> : <div className="card-body">
            <div className="optimizer-recommendation"><div><div className="kpi-label">{optimizationResult.status === "feasible" ? "Recommended hedge strategy" : "Constraint review required"}</div><h2>{optimizationResult.recommendation.title}</h2><p>{optimizationResult.recommendation.description}</p></div><div className="optimizer-uplift"><span>{optimizationTarget === "earnings" ? "Worst-case NII change" : "EVE loss reduction"}</span><strong>{formatMoney(optimizationTarget === "earnings" ? optimizationResult.proposedMetrics.worstAnnualNii - optimizationResult.baselineMetrics.worstAnnualNii : optimizationResult.baselineMetrics.worstEveLoss - optimizationResult.proposedMetrics.worstEveLoss)}</strong></div></div>
            {optimizationResult.status === "infeasible" && <div className="callout warn" role="alert" style={{ marginTop: 16 }}>No candidate met the limit. Current positions are shown for comparison; no trade recommendation is available.</div>}
            {optimizationResult.recommendation.changes.length > 0 && <ul className="hedge-actions">{optimizationResult.recommendation.changes.map((change) => <li key={change.bucket}><strong>{change.bucket === "short" ? "Short" : change.bucket === "medium" ? "Medium" : "Long"} bucket:</strong> adjust by {formatMoney(change.notionalChange)} {change.direction === "pay-fixed" ? "pay fixed / receive floating" : "receive fixed / pay floating"}.</li>)}</ul>}
            <div className="grid grid-3" style={{ margin: "18px 0" }}><div className="callout"><strong>Worst-case annual NII</strong><br />Current {formatMoney(optimizationResult.baselineMetrics.worstAnnualNii)}<br />Proposed {formatMoney(optimizationResult.proposedMetrics.worstAnnualNii)}</div><div className="callout"><strong>Worst EVE loss / Tier 1</strong><br />Current {optimizationResult.baselineMetrics.eveLossPercent.toFixed(2)}%<br />Proposed {optimizationResult.proposedMetrics.eveLossPercent.toFixed(2)}%</div><div className="callout"><strong>Active constraint</strong><br />{optimizationTarget === "earnings" ? <>EVE loss ≤ {optimizationResult.constraints.maxEveLossPercent.toFixed(1)}%</> : <>Annual NII ≥ {formatMoney(optimizationResult.constraints.minAnnualNii)}</>}<br />{optimizationResult.feasibleCandidates} feasible strategies</div></div>
            <h3 className="section-title">Hedge positions by maturity</h3>
            <div className="table-wrap" style={{ margin: "12px 0 20px" }}><table className="data-table"><caption className="chart-summary">Current and proposed synthetic fixed/floating swap positions</caption><thead><tr><th>Maturity bucket</th><th>Current position</th><th>Proposed position</th><th className="num">Synthetic fixed rate</th></tr></thead><tbody>{optimizationResult.baselinePositions.map((current, index) => { const proposed = optimizationResult.proposedPositions[index]!; return <tr key={current.bucket}><td><strong>{current.label}</strong></td><td>{current.direction === "pay-fixed" ? "Pay fixed / receive floating" : "Receive fixed / pay floating"}<br />{formatMoney(current.notional)}</td><td>{proposed.direction === "pay-fixed" ? "Pay fixed / receive floating" : "Receive fixed / pay floating"}<br />{formatMoney(proposed.notional)}</td><td className="num">{formatRate(current.fixedRate)}</td></tr>; })}</tbody></table></div>
            <h3 className="section-title">Scenario comparison</h3>
            <p className="helper">EVE loss is the adverse change in present value, divided by synthetic Tier 1 capital. Favorable value changes count as zero loss.</p>
            <div className="table-wrap" style={{ marginTop: 12 }}><table className="data-table" data-testid="hedge-scenario-results"><caption className="chart-summary">Twelve-month NII and worst adverse EVE change as a percent of synthetic Tier 1 capital</caption><thead><tr><th>Scenario</th><th className="num">Current NII</th><th className="num">Proposed NII</th><th className="num">NII change</th><th className="num">Current EVE loss</th><th className="num">Proposed EVE loss</th></tr></thead><tbody>{optimizationResult.scenarioResults.map((item) => <tr key={item.scenarioId}><td><strong>{item.scenarioName}</strong></td><td className="num">{formatMoney(item.baselineAnnualNii)}</td><td className="num">{formatMoney(item.proposedAnnualNii)}</td><td className="num">{formatMoney(item.niiChange)}</td><td className="num">{item.baselineEveLossPercent.toFixed(2)}%</td><td className="num">{item.proposedEveLossPercent.toFixed(2)}%</td></tr>)}</tbody></table></div>
            <details className="callout" style={{ marginTop: 16 }}><summary><strong>Inspect hedge and valuation assumptions</strong></summary><div className="stack" style={{ gap: 10, marginTop: 12 }}><p>Model {optimizationResult.assumptions.modelVersion} · Synthetic Tier 1 capital {formatMoney(optimizationResult.assumptions.tier1Capital)} · {optimizationResult.searchedCandidates} candidates evaluated</p><p>{optimizationResult.assumptions.discountMethod}</p><p>{optimizationResult.assumptions.eveShockMethod}</p><p>{optimizationResult.assumptions.couponMethod}</p><div className="table-wrap"><table className="data-table"><thead><tr><th>Product</th><th className="num">Assumed maturity</th><th className="num">Monthly runoff</th><th>Coupon behavior</th></tr></thead><tbody>{optimizationResult.assumptions.productProfiles.map((profile) => <tr key={profile.productId}><td>{profile.productName}</td><td className="num">{profile.maturityMonths} months</td><td className="num">{formatRate(profile.monthlyRunoffRate)}</td><td>{profile.couponBehavior}</td></tr>)}</tbody></table></div><ul>{optimizationResult.assumptions.limitations.map((limitation) => <li key={limitation}>{limitation}</li>)}</ul></div></details>
            <div className="callout warn" style={{ marginTop: 16 }}><strong>Treasury review required.</strong> These are synthetic swap and maturity assumptions. Review exposures, hedge accounting, market execution, and bank-specific limits before considering any trade.</div>
          </div>}
        </div>
      </section>}
    </div>
  );
}
