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
  const [optimizationTarget, setOptimizationTarget] = useState<OptimizationTarget>("worst-case-annual-nii");
  const [reallocationShare, setReallocationShare] = useState(0.05);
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
    const result = optimizeBalanceSheet({
      snapshot: optimizerSnapshot,
      scenarioIds: optimizerScenarioIds,
      target: optimizationTarget,
      reallocationShare,
    });
    setOptimizationResult(result);
    notify(`Optimizer evaluated ${optimizerScenarioIds.length} scenarios without changing the governed balance sheet.`);
  }

  return (
    <div className="page" data-testid="scenario-studio">
      <PageHeader
        eyebrow="03 · Scenario Studio"
        title={workspace === "builder" ? "Translate narrative into explicit factor paths" : "Optimize the balance sheet across scenarios"}
        subtitle={workspace === "builder" ? "The Scenario Translator separates interpretation from calculation. Review each model-inferred path, resolve material ambiguity, and only then run the deterministic engine." : "Compare constrained, same-side reallocations across multiple scenarios. The deterministic engine ranks proposals; it never changes the governed book."}
        actions={workspace === "builder" ? <><button className="btn btn-ghost" onClick={() => { void saveDraft(); }} disabled={persistenceUnsafe}><Save aria-hidden="true" />{savedAt ? `Saved ${savedAt}` : "Save draft"}</button><button className="btn btn-rose" onClick={() => { void run(); }} disabled={!scenarioInterpreted || !ambiguitiesAccepted || !calculationAssumptionsConfirmed || aiBusy === "scenario" || persistenceUnsafe} data-testid="run-scenario"><Play aria-hidden="true" />Run scenario</button></> : <button className="btn btn-primary" onClick={runOptimizer} disabled={optimizerScenarioIds.length < 2 || calculationBlockers.length > 0} data-testid="run-optimizer"><Scale aria-hidden="true" />Run optimizer</button>}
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
          <CardHeader title="Optimization constraints" caption="One transparent reallocation at a time; asset and liability totals remain separately conserved." action={<span className="chip chip-live">Deterministic search</span>} />
          <div className="card-body stack" style={{ gap: 15 }}>
            <fieldset className="optimizer-scenarios"><legend>Scenarios ({optimizerScenarioIds.length} selected)</legend>{scenarios.map((item) => <label key={item.id}><input type="checkbox" checked={optimizerScenarioIds.includes(item.id)} onChange={() => toggleOptimizationScenario(item.id)} /><span><strong>{item.name}</strong><small>{item.summary}</small></span></label>)}</fieldset>
            {optimizerScenarioIds.length < 2 && <div className="callout warn" role="alert">Select at least two scenarios to optimize across a range of conditions.</div>}
            <label className="field"><span>Target metric</span><select className="select" value={optimizationTarget} onChange={(event) => { setOptimizationTarget(event.target.value as OptimizationTarget); setOptimizationResult(null); }}><option value="worst-case-annual-nii">Maximize worst-case annual NII</option><option value="average-annual-nii">Maximize average annual NII</option></select></label>
            <label className="field"><span>Maximum one-step shift</span><select className="select" value={reallocationShare} onChange={(event) => { setReallocationShare(Number(event.target.value)); setOptimizationResult(null); }}><option value={0.05}>5% of source balance</option><option value={0.1}>10% of source balance</option><option value={0.15}>15% of source balance</option></select></label>
            {calculationBlockers.length > 0 && <div className="callout warn"><strong>Optimizer blocked.</strong><br />Resolve unknown or rejected engine-active assumptions in the <Link href="/hypotheses">Hypothesis Book</Link>.</div>}
            <button className="btn btn-primary" onClick={runOptimizer} disabled={optimizerScenarioIds.length < 2 || calculationBlockers.length > 0}><Scale aria-hidden="true" />Evaluate constrained shifts</button>
            <p className="helper">The optimizer evaluates the current reviewed snapshot with the seeded central factor paths. It does not persist or apply a balance change.</p>
          </div>
        </div>
        <div className="card span-2">
          <CardHeader title="Optimization proposal" caption="Ranked from deterministic engine results across the selected scenarios; human review remains mandatory." action={optimizationResult ? <span className="chip chip-follow-up">Proposal only</span> : undefined} />
          {!optimizationResult ? <div className="empty-state"><Scale /><h2 className="section-title">Ready to evaluate {optimizerScenarioIds.length} scenarios</h2><p>Choose the target and shift limit, then run the optimizer to compare all eligible same-side product pairs.</p></div> : <div className="card-body">
            <div className="optimizer-recommendation"><div><div className="kpi-label">Recommended constrained action</div><h2>{optimizationResult.fromProductId && optimizationResult.toProductId ? <>Shift {formatMoney(optimizationResult.transferAmount)} from {products.find((item) => item.id === optimizationResult.fromProductId)?.shortName} to {products.find((item) => item.id === optimizationResult.toProductId)?.shortName}</> : "Keep the current allocation"}</h2><p>{optimizationResult.fromProductId ? "This is the highest-ranked one-step shift under the selected target and scenarios." : "No permitted one-step reallocation improved the selected target."}</p></div><div className="optimizer-uplift"><span>Target improvement</span><strong>{formatMoney(optimizationResult.optimizedScore - optimizationResult.baselineScore)}</strong></div></div>
            <div className="grid grid-3" style={{ margin: "18px 0" }}><div className="callout"><strong>Current score</strong><br />{formatMoney(optimizationResult.baselineScore)}</div><div className="callout success"><strong>Optimized score</strong><br />{formatMoney(optimizationResult.optimizedScore)}</div><div className="callout"><strong>Coverage</strong><br />{optimizationResult.scenarioIds.length} scenarios · central paths</div></div>
            <div className="table-wrap"><table className="data-table"><thead><tr><th>Scenario</th><th className="num">Current annual NII</th><th className="num">Proposed annual NII</th><th className="num">Change</th></tr></thead><tbody>{optimizationResult.scenarioResults.map((item) => <tr key={item.scenarioId}><td><strong>{item.scenarioName}</strong></td><td className="num">{formatMoney(item.baselineAnnualNii)}</td><td className="num">{formatMoney(item.optimizedAnnualNii)}</td><td className="num"><strong style={{ color: item.improvement >= 0 ? "var(--green)" : "var(--danger)" }}>{formatMoney(item.improvement)}</strong></td></tr>)}</tbody></table></div>
            <div className="callout warn" style={{ marginTop: 16 }}><strong>Review gate:</strong> this recommendation uses synthetic balances and illustrative constraints. It is not applied to the governed book and is not approved for pricing, liquidity, capital, or regulatory decisions.</div>
          </div>}
        </div>
      </section>}
    </div>
  );
}
