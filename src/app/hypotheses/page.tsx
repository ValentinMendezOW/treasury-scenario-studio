"use client";

import { useMemo, useState } from "react";
import {
  Bot, Check, ChevronDown, ChevronRight, CircleAlert, Clock3, Download, Filter, GitBranch,
  History, Network, Search, ShieldCheck, SlidersHorizontal,
} from "lucide-react";
import { RateResponseCurve } from "@/components/visualizations";
import { CardHeader, ConfidenceRing, PageHeader, StatusChip } from "@/components/primitives";
import { isEngineActiveAssumptionField, useStudio } from "@/components/studio-provider";
import { buildRateResponseCurve, calculateTargetClientRate, productVolumeSignal, volumeMultiplierFromSensitivity } from "@/lib/engine";
import type { SourceType, VolumeSensitivity } from "@/lib/domain";
import { downloadFile, formatPercent, formatRate } from "@/lib/format";
import { products, riskFactors, SYNTHETIC_LABEL } from "@/lib/seeds";
import { buildSnapshot, type ProductParameterOverrides } from "@/lib/studio-model";

const sourceFilters: Array<{ value: SourceType; label: string }> = [
  { value: "interview", label: "Interview" },
  { value: "document", label: "Document" },
  { value: "historical", label: "Historical" },
  { value: "model", label: "Model" },
  { value: "manual", label: "Manual" },
  { value: "synthetic", label: "Synthetic" },
];

export default function HypothesisBookPage() {
  const { assumptions, assumptionHistory, updateAssumption, currentRun, selectedProductId, setSelectedProductId, notify, persistenceStatus } = useStudio();
  const [driver, setDriver] = useState("all");
  const [status, setStatus] = useState("all");
  const [confidence, setConfidence] = useState("all");
  const [owner, setOwner] = useState("all");
  const [source, setSource] = useState("all");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string | null>("retail-savings-beta-mid");
  const [reviewComments, setReviewComments] = useState<Record<string, string>>({});
  const selectedProduct = products.find((product) => product.id === selectedProductId) ?? products[1];
  const filtered = assumptions.filter((item) =>
    (selectedProductId === "all" || item.productId === selectedProductId) &&
    (driver === "all" || item.driver === driver) &&
    (status === "all" || item.status === status) &&
    (confidence === "all" || (confidence === "low" ? item.confidence < .7 : confidence === "medium" ? item.confidence >= .7 && item.confidence < .85 : item.confidence >= .85)) &&
    (owner === "all" || item.owner === owner) &&
    (source === "all" || item.sourceType === source) &&
    (`${item.field} ${item.sourceType} ${item.source} ${item.owner}`.toLowerCase().includes(query.toLowerCase()))
  );

  const parameterOverrides = useMemo<ProductParameterOverrides>(() => Object.fromEntries(products.map((product) => {
    const fieldValue = (field: string, fallback: number) => assumptions.find((item) => item.productId === product.id && item.field === field)?.value ?? fallback;
    return [product.id, {
      betaMid: fieldValue("Middle beta", product.betaMid),
      repricingLagMonths: fieldValue("Repricing lag", product.lagMonths),
      rateFloor: fieldValue("Rate floor", product.floor),
      volumeElasticity: fieldValue("Volume elasticity", product.elasticity),
    }];
  })), [assumptions]);
  const snapshot = useMemo(() => buildSnapshot({}, undefined, parameterOverrides), [parameterOverrides]);
  const domainProduct = snapshot.products.find((item) => item.id === selectedProduct.id)!;
  const sensitivity = snapshot.rateSensitivities.find((item) => item.productId === selectedProduct.id)!;
  const volumeSensitivity = snapshot.volumeSensitivities.find((item) => item.productId === selectedProduct.id)!;
  const selectedRunVolumeSensitivity = currentRun.snapshot.volumeSensitivities.find((item) => item.productId === selectedProduct.id) ?? volumeSensitivity;
  const factor = snapshot.riskFactors.find((item) => item.id === selectedProduct.referenceRateId)!;
  const productRows = currentRun.results.filter((row) => row.productId === selectedProduct.id);
  const scenarioPoint = productRows.at(-1);
  const scenarioReferenceRate = scenarioPoint?.referenceRate ?? factor.baseValue;
  const driverPoint = currentRun.confirmedFactorPaths.filter((path) => path.riskFactorId === selectedRunVolumeSensitivity.driverFactorId).at(-1)?.value
    ?? currentRun.snapshot.riskFactors.find((item) => item.id === selectedRunVolumeSensitivity.driverFactorId)?.baseValue
    ?? 0;
  const baseDriverPoint = currentRun.snapshot.riskFactors.find((item) => item.id === selectedRunVolumeSensitivity.driverFactorId)?.baseValue ?? 0;
  const volumeDriver = riskFactors.find((item) => item.id === volumeSensitivity.driverFactorId)!;
  const selectedRunProduct = currentRun.snapshot.products.find((item) => item.id === selectedProduct.id) ?? domainProduct;
  const currentOfferedRate = scenarioPoint?.clientRate ?? selectedRunProduct.baseClientRate;
  const volumeDisplaySignal = productVolumeSignal(selectedRunProduct, currentOfferedRate, driverPoint, baseDriverPoint);
  const fixedBookPrepayment = domainProduct.assetLiabilityType === "asset" && domainProduct.rateType === "fixed";
  const dependencyDrivers = [...new Set([
    riskFactors.find((item) => item.id === selectedProduct.referenceRateId)?.name ?? selectedProduct.referenceRateId,
    sensitivity.competitorFactorId ? (riskFactors.find((item) => item.id === sensitivity.competitorFactorId)?.name ?? sensitivity.competitorFactorId) : null,
    riskFactors.find((item) => item.id === volumeSensitivity.driverFactorId)?.name ?? volumeSensitivity.driverFactorId,
  ].filter((item): item is string => Boolean(item)))];
  const newProductionCurve = selectedProduct.pricingScope !== "whole-book";
  const curveProduct = newProductionCurve ? { ...domainProduct, rateType: "floating" as const } : domainProduct;
  const curveSensitivity = selectedProduct.id === "mortgages-fixed" ? {
    ...sensitivity,
    pricingMechanic: "floating-fixed-margin" as const,
    fixedMargin: domainProduct.baseClientRate - factor.baseValue,
    rateFloor: null,
    rateCap: null,
  } : sensitivity;
  const displayedRate = (referenceRate: number) => calculateTargetClientRate({
    product: curveProduct,
    sensitivity: curveSensitivity,
    baseReferenceRate: factor.baseValue,
    scenarioReferenceRate: referenceRate,
    competitorRate: curveSensitivity.competitorFactorId ? referenceRate : undefined,
    baseCompetitorRate: curveSensitivity.competitorFactorId ? factor.baseValue : undefined,
  });
  const curve = buildRateResponseCurve(curveProduct, curveSensitivity, factor.baseValue, scenarioReferenceRate);
  const pricingScopeLabel = selectedProduct.pricingScope === "new-production-only" ? "New production only"
    : selectedProduct.pricingScope === "new-and-renewal" ? "New and renewed balances"
      : "Whole book";
  const pricingScopeDescription = selectedProduct.pricingScope === "new-production-only"
    ? "Scenario pricing changes new offers; the current contractual book retains its recorded coupon."
    : selectedProduct.pricingScope === "new-and-renewal"
      ? "Scenario pricing changes new and renewed balances; weighted maturity and repricing lag roll the relationship through the book."
      : "The approved pricing rule applies to the modeled outstanding balance.";
  const rateRuleLabel = selectedProduct.id === "mortgages-fixed"
    ? "Existing-book coupon stays fixed; new-production offer follows the 30Y mortgage rate plus margin."
    : selectedProduct.competitorRelationship;
  const volumeRuleLabel = selectedProduct.side === "liability"
    ? `Balances increase as the offered client rate rises, holding competitor rates constant, and decrease when competitor offers become more attractive. The response has a ${volumeSensitivity.adjustmentLagMonths}-month lag.`
    : fixedBookPrepayment
      ? "Higher offered rates reduce demand for new mortgages. The existing fixed-coupon book is modeled separately: a higher prepayment index reduces retained balances; slower prepayments can retain more balances when market rates rise."
      : `Loan demand and utilization decrease as the actual client borrowing rate rises, with a ${volumeSensitivity.adjustmentLagMonths}-month lag. Caps and floors are applied before the volume response.`;
  const completeness = Math.round(assumptions.filter((item) => item.status !== "unknown" && item.status !== "rejected").length / assumptions.length * 100);
  const approved = assumptions.filter((item) => item.status === "approved").length;
  const openReviewItems = assumptions.filter((item) => item.status !== "approved");
  const calculationBlockers = assumptions.filter((item) => isEngineActiveAssumptionField(item.field) && (item.status === "unknown" || item.status === "rejected"));

  function exportFiltered() {
    downloadFile("hypothesis-book.csv", [`disclaimer,"${SYNTHETIC_LABEL}"`, "product,driver,field,value,unit,confidence,status,source_type,source,version", ...filtered.map((item) => [item.productId, item.driver, item.field, item.textValue ?? item.value, item.unit, item.confidence, item.status, item.sourceType, `"${item.source}"`, item.version].join(","))].join("\n"), "text/csv");
    notify("Filtered Hypothesis Book exported as CSV.");
  }

  function prepareReviewPack() {
    downloadFile("hypothesis-review-pack.json", JSON.stringify({
      disclaimer: SYNTHETIC_LABEL,
      bookScope: "Current governed book; latest active assumption versions",
      selectedRunReference: {
        runId: currentRun.run.id,
        immutableSnapshotVersion: currentRun.run.assumptionSnapshotVersion,
      },
      currentAssumptionVersions: Object.fromEntries(filtered.map((item) => [item.id, item.version])),
      preparedAt: "2026-09-26",
      assumptions: filtered,
    }, null, 2), "application/json");
    notify("Review pack prepared for the assigned approvers.");
  }

  function openCopilotReview() {
    window.dispatchEvent(new CustomEvent("treasury:open-copilot", { detail: {
      prompt: `Challenge the pricing scope, rate relationship, and volume relationship for ${selectedProduct.shortName}.`,
    } }));
  }

  return (
    <div className="page" data-testid="hypothesis-book">
      <PageHeader
        eyebrow="02 · Hypothesis Book"
        title="A governed book of business judgment"
        subtitle="The four engine-active inputs are versioned and evidence-linked; informational metadata and fixed synthetic configuration are disclosed separately from the deterministic engine."
        actions={<><button className="btn btn-ghost" onClick={exportFiltered}><Download aria-hidden="true" />Export filtered</button><button className="btn btn-primary" onClick={prepareReviewPack}><ShieldCheck aria-hidden="true" />Prepare review pack</button></>}
      />

      <section className="grid grid-4" style={{ marginBottom: 16 }}>
        <div className="card card-pad"><div className="kpi-label">Completeness</div><div className="kpi-value">{completeness}%</div><div className="kpi-foot good"><Check /> {assumptions.length - assumptions.filter((item) => item.status === "unknown").length} of {assumptions.length} fields known</div></div>
        <div className="card card-pad"><div className="kpi-label">Approval coverage</div><div className="kpi-value">{approved} / {assumptions.length}</div><div className="kpi-foot">Material parameters require named approval</div></div>
        <div className="card card-pad"><div className="kpi-label">Average confidence</div><div className="kpi-value">{formatPercent(assumptions.reduce((sum, item) => sum + item.confidence, 0) / assumptions.length)}</div><div className="kpi-foot">Simple mean; not a probability</div></div>
        <div className="card card-pad"><div className="kpi-label">Open review items</div><div className="kpi-value">{openReviewItems.length}</div><div className="kpi-foot bad"><Clock3 /> {openReviewItems.filter((item) => item.material).length} material items awaiting approval</div></div>
      </section>

      <section className="card">
        <CardHeader title="Assumption register" caption="Current governed book: filter by product, driver, status, confidence, owner, or provenance. Selected-run snapshots remain immutable and separate." action={<span className="chip chip-live">Latest active versions</span>} />
        <div className="filter-bar" style={{ gridTemplateColumns: "1.4fr repeat(4, 1fr)" }}>
          <label className="field"><span className="chart-summary">Search assumptions</span><span style={{ position: "relative" }}><Search size={12} style={{ position: "absolute", left: 9, top: 9, color: "#7b8995" }} /><input className="input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search field, source, owner…" style={{ paddingLeft: 27 }} /></span></label>
          <select className="select" aria-label="Filter by product" value={selectedProductId} onChange={(event) => setSelectedProductId(event.target.value)}><option value="all">All products</option>{products.map((item) => <option key={item.id} value={item.id}>{item.shortName}</option>)}</select>
          <select className="select" aria-label="Filter by driver" value={driver} onChange={(event) => setDriver(event.target.value)}><option value="all">All drivers</option><option>Rate pass-through</option><option>Volume behavior</option><option>Contract</option></select>
          <select className="select" aria-label="Filter by status" value={status} onChange={(event) => setStatus(event.target.value)}><option value="all">All statuses</option><option value="approved">Approved</option><option value="draft">Draft</option><option value="follow-up">Follow-up</option><option value="unknown">Unknown</option><option value="rejected">Rejected</option></select>
          <select className="select" aria-label="Filter by confidence" value={confidence} onChange={(event) => setConfidence(event.target.value)}><option value="all">All confidence</option><option value="low">Below 70%</option><option value="medium">70–84%</option><option value="high">85%+</option></select>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th aria-label="Expand" /><th>Product / assumption</th><th>Driver</th><th className="num">Value</th><th>Evidence</th><th>Owner</th><th>Status</th><th className="num">Confidence</th><th className="num">Version</th></tr></thead>
            <tbody>{filtered.map((item) => {
              const product = products.find((candidate) => candidate.id === item.productId)!;
              const isExpanded = expanded === item.id;
              return <FragmentRow key={item.id}>
                <tr data-testid={`hypothesis-${item.id}`}><td><button className="mini-btn" aria-expanded={isExpanded} aria-label={`${isExpanded ? "Collapse" : "Expand"} ${item.field}`} onClick={() => setExpanded(isExpanded ? null : item.id)}>{isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}</button></td><td><strong className="table-link">{item.field}</strong><div className="table-sub">{product.shortName}</div></td><td>{item.driver}</td><td className="num"><strong>{item.textValue ?? (item.unit === "%" ? formatRate(item.value) : `${item.value}${item.unit === "x" ? "×" : ` ${item.unit}`}`)}</strong></td><td>{item.source}<div className="table-sub">{item.sourceType} · {item.evidence}</div></td><td>{item.owner.split(" · ")[0]}</td><td><StatusChip status={item.status} /></td><td className="num"><span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><ConfidenceRing value={item.confidence} />{formatPercent(item.confidence)}</span></td><td className="num">v{item.version}</td></tr>
                {isExpanded && <tr><td colSpan={9} style={{ background: "#f8fbfd", padding: 16 }}><div className="grid grid-3"><div><div className="kpi-label">Evidence excerpt</div><p className="section-copy" style={{ marginTop: 7 }}>“{item.evidence}”</p><p className="helper">Verbatim from the persisted source excerpt; confidence and review status are separate judgments.</p></div><div><div className="kpi-label">Review basis</div><div style={{ marginTop: 8, display: "grid", gap: 7 }}><div className="callout"><strong>Recorded value</strong><br />{item.textValue ?? item.value}{item.textValue ? "" : item.unit}</div><div className="meter-row"><span>Evidence confidence</span><div className="progress-track"><div className="progress-fill" style={{ width: `${item.confidence * 100}%`, background: "var(--teal)" }} /></div><strong>{formatPercent(item.confidence)}</strong></div></div></div><div><div className="kpi-label">Review action</div><div className="assumption-actions"><button className="mini-btn accept" disabled={persistenceStatus === "saving" || persistenceStatus === "error"} onClick={() => updateAssumption(item.id, { status: "approved" })}><Check size={10} />Approve</button><button className="mini-btn" disabled={persistenceStatus === "saving" || persistenceStatus === "error"} onClick={() => updateAssumption(item.id, { status: "draft", reviewComment: "Returned for clarification" })}>Request change</button><button className="mini-btn reject" disabled={persistenceStatus === "saving" || persistenceStatus === "error"} onClick={() => updateAssumption(item.id, { status: "rejected" })}>Reject</button></div><label className="field" style={{ marginTop: 10 }}><span>Review comment</span><input className="input" aria-label={`Review comment for ${item.field}`} value={reviewComments[item.id] ?? item.reviewComment ?? ""} onChange={(event) => setReviewComments((current) => ({ ...current, [item.id]: event.target.value }))} /></label><button className="mini-btn" style={{ marginTop: 6 }} disabled={persistenceStatus === "saving" || persistenceStatus === "error" || !((reviewComments[item.id] ?? item.reviewComment ?? "").trim())} onClick={() => updateAssumption(item.id, { reviewComment: (reviewComments[item.id] ?? item.reviewComment ?? "").trim() })}>Save comment</button><div className="helper" style={{ marginTop: 8 }}>Each successful decision or comment creates a new persisted version and audit event.</div>{persistenceStatus === "error" && <div className="callout warn" role="alert" style={{ marginTop: 8 }}>The last governed change did not save. Refresh to reload the persisted book before continuing.</div>}</div></div></td></tr>}
              </FragmentRow>;
            })}</tbody>
          </table>
        </div>
        <div className="card-body" style={{ borderTop: "1px solid var(--line)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}><span className="helper"><Filter size={11} style={{ verticalAlign: "middle" }} /> Showing {filtered.length} of {assumptions.length} governed assumptions</span><div style={{ display: "flex", gap: 10, flexWrap: "wrap", maxWidth: "100%" }}><label className="field" style={{ gridTemplateColumns: "auto 165px", alignItems: "center" }}><span>Owner</span><select className="select" value={owner} onChange={(event) => setOwner(event.target.value)}><option value="all">Any owner</option>{[...new Set(assumptions.map((item) => item.owner))].map((value) => <option key={value} value={value}>{value.split(" · ")[0]}</option>)}</select></label><label className="field" style={{ gridTemplateColumns: "auto 150px", alignItems: "center" }}><span>Source</span><select className="select" value={source} onChange={(event) => setSource(event.target.value)}><option value="all">Any source</option>{sourceFilters.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label></div></div>
      </section>

      {calculationBlockers.length > 0 && <div className="callout warn" role="alert" style={{ marginTop: 16 }}><CircleAlert aria-hidden="true" size={13} style={{ verticalAlign: "middle", marginRight: 6 }} /><strong>Current working book is not runnable.</strong> Resolve {calculationBlockers.length} unknown or rejected engine-active assumption{calculationBlockers.length === 1 ? "" : "s"}: {calculationBlockers.slice(0, 3).map((item) => `${products.find((product) => product.id === item.productId)?.shortName ?? item.productId} · ${item.field}`).join(", ")}{calculationBlockers.length > 3 ? ", …" : ""}. The charts still show the recorded working-book values for review.</div>}

      <section className="grid grid-3" style={{ marginTop: 16 }} aria-label={`${selectedProduct.shortName} modeling scope`}>
        <div className="card card-pad"><div className="kpi-label">Pricing application</div><div className="logic-title">{pricingScopeLabel}</div><p className="section-copy">{pricingScopeDescription}</p></div>
        <div className="card card-pad"><div className="kpi-label">Rate relationship</div><div className="logic-title">{sensitivity.pricingMechanic.replaceAll("-", " ")}</div><p className="section-copy">{rateRuleLabel}</p></div>
        <div className="card card-pad"><div className="kpi-label">Volume relationship</div><div className="logic-title">{selectedProduct.side === "liability" ? "Higher offered rate → higher balance" : fixedBookPrepayment ? "New demand and existing-book runoff" : "Higher borrowing rate → lower demand"}</div><p className="section-copy">{volumeRuleLabel}</p><button className="mini-btn" style={{ marginTop: 10 }} onClick={openCopilotReview}><Bot size={12} />Ask Copilot to challenge this logic</button></div>
      </section>

      <section className="grid grid-2" style={{ marginTop: 16 }}>
        <div className="card">
          <CardHeader title={`${selectedProduct.shortName} · ${newProductionCurve ? "New-production pricing" : "Pass-through"} curve`} caption={newProductionCurve ? "The offer curve moves with the reference rate; the deterministic current-book NII engine keeps existing contractual coupons separate." : "Current working-book beta, lag, and floor drive the curve; the rose point is the immutable selected-run ending marker."} action={<span className="chip chip-live">Deterministic relationship</span>} />
          <div className="card-body"><RateResponseCurve data={curve} lowerInflectionRate={curveSensitivity.lowerInflectionRate} upperInflectionRate={curveSensitivity.upperInflectionRate} current={{ referenceRate: factor.baseValue, clientRate: displayedRate(factor.baseValue), label: "Base" }} scenario={{ referenceRate: scenarioReferenceRate, clientRate: displayedRate(scenarioReferenceRate), label: "Selected run" }} height={250} />{selectedProduct.pricingScope === "new-production-only" && <div className="callout" style={{ marginTop: 8 }}><strong>Scope control:</strong> this curve governs new-production pricing only. Existing-book NII continues to use the fixed contractual coupon until a reviewed production-flow assumption is added.</div>}{selectedProduct.pricingScope === "new-and-renewal" && <div className="callout" style={{ marginTop: 8 }}><strong>Scope control:</strong> the offer applies to new and renewed balances; weighted maturity and the reviewed repricing lag proxy how it enters the modeled book.</div>}</div>
        </div>
        <div className="card">
          <CardHeader title="Volume sensitivity S-curve" caption={selectedProduct.side === "liability" ? "Deposit volume increases with the offered client rate, holding competitor rates constant. The marker reflects the selected run’s change in rate advantage versus competitors." : fixedBookPrepayment ? "Existing-book retention versus prepayment index, separate from new-loan demand. New mortgage demand decreases with higher offered rates; origination flows require a reviewed assumption before entering NII." : "Loan demand decreases with the actual client borrowing rate after caps and floors. The marker reflects the selected run’s client-rate change."} />
          <div className="card-body"><VolumeCurve sensitivity={volumeSensitivity} marker={volumeDisplaySignal} driverUnit={fixedBookPrepayment ? volumeDriver.unit : "%"} xLabel={selectedProduct.side === "liability" ? "Client-rate advantage vs competitors (change)" : fixedBookPrepayment ? `${volumeDriver.name} move` : "Client borrowing-rate change"} /><div className="legend" style={{ justifyContent: "center" }}><span className="legend-item"><span className="legend-swatch" style={{ background: "var(--teal)" }} /> Working-book engine response</span><span className="legend-item"><span className="legend-swatch" style={{ background: "var(--rose)" }} /> Selected-run marker</span></div></div>
        </div>
      </section>

      <section className="grid grid-3" style={{ marginTop: 16 }}>
        <div className="card">
          <CardHeader title="Rate-component decomposition" caption="Current working-book base state: reference / FTP plus residual commercial margin equals client rate." />
          <div className="card-body"><RateComponentDecomposition productId={selectedProduct.id} referenceLabel={factor.name} referenceRate={factor.baseValue} clientRate={domainProduct.baseClientRate} mechanic={sensitivity.pricingMechanic} sensitiveComponent={sensitivity.sensitiveComponent} /></div>
        </div>
        <div className="card">
          <CardHeader title="Calculation dependency chain" caption="What enters the deterministic engine, which reviewed rules transform it, and which outputs are produced." action={<Network size={15} color="var(--navy)" />} />
          <div className="card-body"><DependencyMap productId={selectedProduct.id} drivers={dependencyDrivers} rules={[pricingScopeLabel, sensitivity.pricingMechanic.replaceAll("-", " "), sensitivity.lagMonths ? `${sensitivity.lagMonths}-month rate lag` : "Immediate rate response", volumeSensitivity.adjustmentLagMonths ? `${volumeSensitivity.adjustmentLagMonths}-month balance lag` : "Immediate balance response"]} outputs={[selectedProduct.pricingScope === "new-production-only" ? "New-production offer" : selectedProduct.pricingScope === "new-and-renewal" ? "New / renewal offer" : "Client rate", "Balance path", "Monthly NII"]} /></div>
        </div>
        <div className="card">
          <CardHeader title="Confidence heatmap" caption="Products × material assumption families." action={<SlidersHorizontal size={15} color="var(--navy)" />} />
          <div className="card-body"><ConfidenceHeatmap assumptions={assumptions} /></div>
        </div>
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <CardHeader title="Version history" caption="Historical runs retain their original snapshot even after parameters change." action={<History size={15} color="var(--navy)" />} />
        <div className="card-body audit-list">{assumptionHistory.slice(0, 4).map((item) => <div className="audit-item" key={`${item.id}-${item.version}`}><span className="audit-dot" /><div><div className="audit-title">{item.field} · prior v{item.version}</div><div className="audit-copy">{item.textValue ?? item.value}{item.unit} · superseded · retained before the current version.</div></div><span className="audit-time">{item.updatedAt}</span></div>)}{assumptionHistory.length === 0 && <div className="empty-state"><History /><strong>No superseded versions yet</strong><p className="helper">The first review action will retain the prior row here.</p></div>}<div className="audit-item"><span className="audit-dot" /><div><div className="audit-title">{currentRun.run.assumptionSnapshotVersion} · Selected-run lock</div><div className="audit-copy">Used by {currentRun.run.id}; immutable and reproducible after current-book changes.</div></div><span className="audit-time">{currentRun.snapshot.capturedAt.slice(0, 10)}</span></div></div>
      </section>
    </div>
  );
}

function FragmentRow({ children }: { children: React.ReactNode }) { return <>{children}</>; }

function VolumeCurve({ sensitivity, marker, driverUnit, xLabel }: { sensitivity: VolumeSensitivity; marker: number; driverUnit: string; xLabel: string }) {
  const min = sensitivity.lowerBoundMultiplier;
  const max = sensitivity.upperBoundMultiplier;
  const extent = driverUnit === "%" ? 0.03 : Math.max(0.5, Math.abs(marker) * 1.2);
  const points = Array.from({ length: 61 }, (_, index) => {
    const x = -extent + index * (extent * 2 / 60);
    const y = volumeMultiplierFromSensitivity(x, 0, sensitivity);
    return { x, y };
  });
  const xPx = (x: number) => 35 + (x + extent) / (extent * 2) * 420;
  const yPx = (y: number) => 160 - (y - min) / (max - min) * 125;
  const selectedMarker = Math.max(-extent, Math.min(extent, marker));
  const formatSignal = (value: number) => driverUnit === "%" ? `${Math.round(value * 10_000)} bp` : `${value >= 0 ? "+" : ""}${value.toFixed(2)} ${driverUnit}`;
  return <figure style={{ margin: 0 }}><svg viewBox="0 0 480 190" style={{ width: "100%", height: 225 }} role="img" aria-label={`Current working-book bounded volume response from ${min} to ${max}; selected-run ${xLabel.toLowerCase()} ${formatSignal(marker)}`}><line x1="35" y1="160" x2="455" y2="160" stroke="#d8e1e9" /><line x1="35" y1="35" x2="35" y2="160" stroke="#d8e1e9" /><line x1={xPx(selectedMarker)} y1="35" x2={xPx(selectedMarker)} y2="160" stroke="#b64e72" strokeDasharray="4 4" /><path d={points.map((point, index) => `${index ? "L" : "M"}${xPx(point.x).toFixed(1)},${yPx(point.y).toFixed(1)}`).join(" ")} fill="none" stroke="#138a78" strokeWidth="3" /><text x="35" y="179" fontSize="8" fill="#607080">{formatSignal(-extent)}</text><text x="403" y="179" fontSize="8" fill="#607080">{formatSignal(extent)}</text><text x="40" y="31" fontSize="8" fill="#607080">{max.toFixed(2)}×</text><text x="40" y="157" fontSize="8" fill="#607080">{min.toFixed(2)}×</text><text x="245" y="188" textAnchor="middle" fontSize="8" fill="#607080">{xLabel}</text></svg><figcaption className="chart-summary">Current working-book bounded engine function. Selected-run marker: {formatSignal(marker)}; working-book bounds {min.toFixed(2)}×–{max.toFixed(2)}×.</figcaption></figure>;
}

function RateComponentDecomposition({ productId, referenceLabel, referenceRate, clientRate, mechanic, sensitiveComponent }: { productId: string; referenceLabel: string; referenceRate: number; clientRate: number; mechanic: string; sensitiveComponent: string }) {
  const commercialMargin = clientRate - referenceRate;
  return <figure style={{ margin: 0 }}><div style={{ display: "grid", gap: 9 }}><div className="callout"><strong>Reference / FTP · {referenceLabel}</strong><br />{formatRate(referenceRate)}</div><div className="callout"><strong>Commercial margin / residual spread</strong><br />{formatRate(commercialMargin)}</div><div className="callout success"><strong>Client rate</strong><br />{formatRate(clientRate)}</div></div><div className="helper" style={{ marginTop: 10 }}>{formatRate(referenceRate)} {commercialMargin < 0 ? "−" : "+"} {formatRate(Math.abs(commercialMargin))} = {formatRate(clientRate)} · {sensitiveComponent.replaceAll("-", " ")} · {mechanic.replaceAll("-", " ")}</div><figcaption className="chart-summary">Current working-book base decomposition for {productId}: reference or FTP {formatRate(referenceRate)}, residual commercial margin {formatRate(commercialMargin)}, and client rate {formatRate(clientRate)}. The residual is descriptive, not a separately calibrated engine assumption.</figcaption></figure>;
}

function DependencyMap({ productId, drivers, rules, outputs }: { productId: string; drivers: string[]; rules: string[]; outputs: string[] }) {
  return <figure style={{ margin: 0 }}><div className="dependency-flow"><div><div className="kpi-label">Scenario drivers</div>{drivers.map((driver) => <div className="dependency-node input" key={driver}>{driver}</div>)}</div><GitBranch className="dependency-arrow" size={22} aria-hidden="true" /><div><div className="kpi-label">Reviewed rules</div>{rules.map((rule) => <div className="dependency-node rule" key={rule}>{rule}</div>)}</div><GitBranch className="dependency-arrow" size={22} aria-hidden="true" /><div><div className="kpi-label">Engine outputs</div>{outputs.map((output) => <div className="dependency-node output" key={output}>{output}</div>)}</div></div><figcaption className="chart-summary">Product {productId} converts {drivers.join(", ")} through {rules.join(", ")} into {outputs.join(", ")}.</figcaption></figure>;
}

function ConfidenceHeatmap({ assumptions }: { assumptions: Array<{ productId: string; field: string; confidence: number }> }) {
  const columns = [{ label: "Beta", field: "Middle beta" }, { label: "Lag", field: "Repricing lag" }, { label: "Volume", field: "Volume elasticity" }, { label: "Floor", field: "Rate floor" }];
  return <div className="heatmap" style={{ gridTemplateColumns: "73px repeat(4, 1fr)" }}><span />{columns.map((column) => <span className="heatmap-head" key={column.field}>{column.label}</span>)}{products.map((product) => <FragmentRow key={product.id}><span className="heatmap-label">{product.shortName}</span>{columns.map((column) => { const score = assumptions.find((item) => item.productId === product.id && item.field === column.field)?.confidence ?? 0; const color = score >= .85 ? "#dcefd5" : score >= .7 ? "#fff0cb" : "#f7dfe3"; return <span className="heatmap-cell" style={{ background: color, color: score >= .85 ? "#3d6c2a" : score >= .7 ? "#805b16" : "#91394a" }} key={column.field}>{Math.round(score * 100)}</span>; })}</FragmentRow>)}</div>;
}
