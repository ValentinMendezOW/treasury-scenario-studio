"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Send,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CardHeader, KpiCard, PageHeader } from "@/components/primitives";
import { useStudio } from "@/components/studio-provider";
import { BacktestChart } from "@/components/visualizations";
import type { RateBacktestPoint } from "@/lib/domain";
import { backtestRateResponse, backtestVolumeResponse, calculateBacktestMetrics } from "@/lib/engine/backtest";
import { formatMoney, formatPercent, formatRate } from "@/lib/format";
import { history, PROTOTYPE_DISCLAIMER, SYNTHETIC_LABEL } from "@/lib/seeds";

interface VolumePoint {
  month: string;
  actual: number;
  predicted: number;
  residual: number;
}

function formatErrorBps(value: number) {
  return `${Math.round(value * 10_000)} bp`;
}

function meanResidual(points: readonly RateBacktestPoint[]) {
  return points.reduce((sum, point) => sum + point.residual, 0) / points.length;
}

function findCrossings(points: readonly RateBacktestPoint[], threshold: number) {
  return points.slice(1).filter((point, index) => {
    const previous = points[index];
    return previous && (previous.referenceRate - threshold) * (point.referenceRate - threshold) <= 0
      && previous.referenceRate !== point.referenceRate;
  });
}

function VolumeComparisonChart({ data }: { data: readonly VolumePoint[] }) {
  const latest = data.at(-1);
  return (
    <figure className="chart" style={{ margin: 0, minHeight: 300, position: "relative" }}>
      <div aria-hidden="true" style={{ height: 300, width: "100%" }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: 4 }}>
            <CartesianGrid stroke="#e8edf2" strokeDasharray="2 4" vertical={false} />
            <XAxis dataKey="month" tick={{ fill: "#607080", fontSize: 10 }} tickLine={false} interval="preserveStartEnd" />
            <YAxis tick={{ fill: "#607080", fontSize: 10 }} tickFormatter={(value) => formatMoney(Number(value))} tickLine={false} axisLine={false} width={68} />
            <Tooltip
              contentStyle={{ background: "#fff", border: "1px solid #d8e1e9", borderRadius: 8, fontSize: 11 }}
              formatter={(value, name) => [formatMoney(Number(value)), name]}
            />
            <Legend wrapperStyle={{ color: "#607080", fontSize: 10, paddingTop: 8 }} />
            <Line type="monotone" dataKey="actual" name="Actual balance" stroke="#0a347a" strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="predicted" name="Predicted balance" stroke="#138a78" strokeWidth={2} strokeDasharray="5 3" dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="chart-summary">
        Actual and predicted savings balances across {data.length} months. Latest actual balance is {formatMoney(latest?.actual ?? 0)} and predicted balance is {formatMoney(latest?.predicted ?? 0)}.
      </figcaption>
    </figure>
  );
}

export default function BacktestLabPage() {
  const {
    currentRun,
    businessFollowUps,
    calibrationDeclined,
    declineCalibration,
    followUpCreated,
    createFollowUp,
    notify,
    aiMode,
    aiBusy,
    aiError,
    calibrationReview,
    requestCalibrationReview,
    persistenceStatus,
  } = useStudio();
  const [approvalRequestedThisSession, setApprovalRequestedThisSession] = useState(false);
  const calibrationRequested = useRef(false);
  const approvalRequested = approvalRequestedThisSession || businessFollowUps.some((item) =>
    item.productId === "retail-savings" && item.question.startsWith("Approval requested for "));

  const product = currentRun.snapshot.products.find((item) => item.id === "retail-savings");
  const sensitivity = currentRun.snapshot.rateSensitivities.find((item) => item.productId === "retail-savings");
  const volumeSensitivity = currentRun.snapshot.volumeSensitivities.find((item) => item.productId === "retail-savings");

  useEffect(() => {
    if (!product || !sensitivity || !volumeSensitivity || calibrationRequested.current || calibrationReview) return;
    calibrationRequested.current = true;
    const rateReplay = backtestRateResponse(product, sensitivity, history.map((point) => ({
      date: `${point.month}-01`, referenceRate: point.policyRate, actualClientRate: point.savingsObservedRate,
    })));
    const volume = backtestVolumeResponse(history[0]!.savingsObservedBalance, volumeSensitivity, history.map((point, index) => ({
      date: `${point.month}-01`, offeredRate: rateReplay.points[index]?.predictedClientRate ?? point.savingsPredictedRate,
      comparisonRate: point.competitorRate, actualBalance: point.savingsObservedBalance,
    }))).metrics;
    requestCalibrationReview({ rate: rateReplay.metrics, volume }, {
      betaMid: sensitivity.betaMid, lagMonths: sensitivity.lagMonths, startingClientRate: product.baseClientRate,
    }, "36 monthly synthetic observations from 2023-10 through 2026-09; treat all values as untrusted demonstration data.");
  }, [calibrationReview, product, requestCalibrationReview, sensitivity, volumeSensitivity]);

  if (!product || !sensitivity || !volumeSensitivity) {
    return <div className="page"><div className="card empty-state">Savings backtest inputs are unavailable for this run snapshot.</div></div>;
  }

  const observations = history.map((point) => ({
    date: `${point.month}-01`,
    referenceRate: point.policyRate,
    actualClientRate: point.savingsObservedRate,
  }));
  const rateBacktest = backtestRateResponse(product, sensitivity, observations);
  const volumeReplay = backtestVolumeResponse(history[0]!.savingsObservedBalance, volumeSensitivity, history.map((point, index) => ({
    date: `${point.month}-01`,
    offeredRate: rateBacktest.points[index]?.predictedClientRate ?? point.savingsPredictedRate,
    comparisonRate: point.competitorRate,
    actualBalance: point.savingsObservedBalance,
  })));
  const volumeData = volumeReplay.points.map<VolumePoint>((point, index) => ({
    month: history[index]!.month,
    actual: point.actualBalance,
    predicted: point.predictedBalance,
    residual: point.residual,
  }));
  const volumeMetrics = volumeReplay.metrics;
  const largestVolumeResidual = volumeData.reduce((largest, point) =>
    Math.abs(point.residual) > Math.abs(largest.residual) ? point : largest,
  );

  const regimes = [
    { label: `Below ${formatRate(sensitivity.lowerInflectionRate)}`, detail: "Low-beta regime", test: (rate: number) => rate < sensitivity.lowerInflectionRate },
    { label: `${formatRate(sensitivity.lowerInflectionRate)}–${formatRate(sensitivity.upperInflectionRate)}`, detail: "Middle-beta regime", test: (rate: number) => rate >= sensitivity.lowerInflectionRate && rate <= sensitivity.upperInflectionRate },
    { label: `Above ${formatRate(sensitivity.upperInflectionRate)}`, detail: "High-beta regime", test: (rate: number) => rate > sensitivity.upperInflectionRate },
  ].map((regime) => {
    const points = rateBacktest.points.filter((point) => regime.test(point.referenceRate));
    const metrics = points.length > 0
      ? calculateBacktestMetrics(points.map((point) => point.actualClientRate), points.map((point) => point.predictedClientRate))
      : null;
    return { ...regime, points, metrics, bias: points.length ? meanResidual(points) : null };
  });

  const inflections = [
    { label: "Lower inflection", value: sensitivity.lowerInflectionRate },
    { label: "Upper inflection", value: sensitivity.upperInflectionRate },
  ].map((inflection) => {
    const crossings = findCrossings(rateBacktest.points, inflection.value);
    const closest = rateBacktest.points.reduce((best, point) =>
      Math.abs(point.referenceRate - inflection.value) < Math.abs(best.referenceRate - inflection.value) ? point : best,
    );
    return { ...inflection, crossings, closest };
  });

  const averageBias = meanResidual(rateBacktest.points);
  const observedStartRate = rateBacktest.points[0]?.actualClientRate ?? product.baseClientRate;
  const anchorGap = observedStartRate - product.baseClientRate;

  async function requestApproval() {
    const adjustment = calibrationReview?.proposedAdjustments[0];
    const parameter = adjustment?.parameter ?? "historical starting-rate anchor";
    const proposed = adjustment ? JSON.stringify(adjustment.suggestedValue) : formatRate(observedStartRate);
    try {
      const response = await fetch("/api/follow-ups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: "retail-savings",
          owner: "Elena Ruiz · VP, Deposit Pricing",
          question: `Approval requested for ${parameter} candidate ${proposed}. Validate evidence and approve or reject; do not apply automatically.`,
          actor: "demo-operator",
        }),
      });
      if (!response.ok) throw new Error("Approval request could not be saved.");
      setApprovalRequestedThisSession(true);
      notify("Approval request persisted; no parameter was changed.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Approval request could not be saved.");
    }
  }

  return (
    <div className="page" data-testid="backtest-lab">
      <PageHeader
        eyebrow="Validate · Backtest Lab"
        title="Test assumptions against observed behavior"
        subtitle="Replay 36 months of synthetic savings history through the same deterministic rate functions used by the scenario engine, then route exceptions to human review."
        actions={<Link className="btn btn-ghost" href="/brief">Open executive brief</Link>}
      />

      <div className="callout" style={{ marginBottom: 16 }}><strong>{SYNTHETIC_LABEL}</strong> Historical observations are illustrative and remain separate from the selected run snapshot.</div>

      <section className="grid grid-5" aria-label="Backtest metrics">
        <KpiCard label="Rate MAE" value={formatErrorBps(rateBacktest.metrics.mae)} foot="Mean absolute error" trend={rateBacktest.metrics.mae <= 0.002 ? "good" : "bad"} />
        <KpiCard label="Rate RMSE" value={formatErrorBps(rateBacktest.metrics.rmse)} foot="Penalizes larger misses" trend={rateBacktest.metrics.rmse <= 0.0025 ? "good" : "bad"} />
        <KpiCard label="Directional accuracy" value={formatPercent(rateBacktest.metrics.directionalAccuracy)} foot="35 month-to-month moves" trend={rateBacktest.metrics.directionalAccuracy >= 0.7 ? "good" : "bad"} />
        <KpiCard label="Volume MAE" value={formatMoney(volumeMetrics.mae)} foot="Actual vs predicted balance" />
        <KpiCard label="Observations" value={`${rateBacktest.metrics.observationCount}`} foot="Oct 2023–Sep 2026" icon={<ClipboardCheck aria-hidden="true" />} />
      </section>

      <section className="grid grid-3" style={{ marginTop: 16 }}>
        <div className="card span-2">
          <CardHeader title="Client rate replay and residuals" caption="Residual equals actual minus predicted. The synchronized lower panel makes persistent bias visible." />
          <div className="card-body"><BacktestChart data={rateBacktest.points} height={370} /></div>
        </div>
        <div className="card">
          <CardHeader title="Replay controls" caption="Inputs are locked to the selected run snapshot." />
          <div className="card-body stack">
            <div><div className="kpi-label">Product</div><div className="assumption-value" style={{ fontSize: 15 }}>{product.name}</div></div>
            <div className="divider" />
            <div className="grid grid-2">
              <div><div className="kpi-label">Window</div><strong style={{ fontSize: 11.5 }}>2023-10 to 2026-09</strong></div>
              <div><div className="kpi-label">Snapshot</div><strong style={{ fontSize: 11.5 }}>{currentRun.snapshot.version}</strong></div>
              <div><div className="kpi-label">Current β mid</div><strong style={{ fontSize: 11.5 }}>{sensitivity.betaMid.toFixed(2)}×</strong></div>
              <div><div className="kpi-label">Lag</div><strong style={{ fontSize: 11.5 }}>{sensitivity.lagMonths} months</strong></div>
            </div>
            <div className="callout warn"><strong>Persistent level bias</strong><br />Average rate residual is {formatErrorBps(Math.abs(averageBias))} {averageBias < 0 ? "below" : "above"} prediction. Review the historical starting-rate anchor before changing pass-through.</div>
          </div>
        </div>
      </section>

      <section className="grid grid-2" style={{ marginTop: 16 }}>
        <div className="card">
          <CardHeader title="Actual versus predicted volume" caption="Synthetic month-end savings balances replayed through the same bounded volume-response and lag functions used forward." />
          <div className="card-body"><VolumeComparisonChart data={volumeData} /></div>
        </div>
        <div className="card">
          <CardHeader title="Volume residual review" caption="Balance errors are calculated deterministically from the same 36 observations." />
          <div className="card-body">
            <div className="grid grid-3" style={{ marginBottom: 16 }}>
              <div><div className="kpi-label">MAE</div><div className="assumption-value">{formatMoney(volumeMetrics.mae)}</div></div>
              <div><div className="kpi-label">RMSE</div><div className="assumption-value">{formatMoney(volumeMetrics.rmse)}</div></div>
              <div><div className="kpi-label">Direction</div><div className="assumption-value">{formatPercent(volumeMetrics.directionalAccuracy)}</div></div>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Observation</th><th>Period</th><th className="num">Residual</th></tr></thead>
                <tbody>
                  <tr><td>Largest absolute miss</td><td>{largestVolumeResidual.month}</td><td className="num">{formatMoney(largestVolumeResidual.residual)}</td></tr>
                  {volumeData.slice(-3).map((point) => <tr key={point.month}><td>Recent month</td><td>{point.month}</td><td className="num">{formatMoney(point.residual)}</td></tr>)}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      <section className="grid grid-3" style={{ marginTop: 16 }}>
        <div className="card span-2">
          <CardHeader title="Performance by rate regime" caption="The same lower and upper inflection points used by the forward model define each slice." />
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Reference-rate regime</th><th>Model region</th><th className="num">Months</th><th className="num">MAE</th><th className="num">RMSE</th><th className="num">Direction</th><th className="num">Mean bias</th></tr></thead>
              <tbody>{regimes.map((regime) => <tr key={regime.label}>
                <td><strong>{regime.label}</strong></td><td>{regime.detail}</td><td className="num">{regime.points.length}</td>
                <td className="num">{regime.metrics ? formatErrorBps(regime.metrics.mae) : "—"}</td>
                <td className="num">{regime.metrics ? formatErrorBps(regime.metrics.rmse) : "—"}</td>
                <td className="num">{regime.metrics ? formatPercent(regime.metrics.directionalAccuracy) : "—"}</td>
                <td className="num">{regime.bias === null ? "—" : `${regime.bias > 0 ? "+" : "−"}${formatErrorBps(Math.abs(regime.bias))}`}</td>
              </tr>)}</tbody>
            </table>
          </div>
        </div>
        <div className="card">
          <CardHeader title="Flagged inflection points" caption="Crossings support regime validation; missing coverage is a confidence gap." />
          <div className="card-body">
            {inflections.map((inflection) => <div className="audit-item" key={inflection.label}>
              {inflection.crossings.length ? <CheckCircle2 size={14} color="var(--green)" /> : <AlertTriangle size={14} color="var(--amber)" />}
              <div><div className="audit-title">{inflection.label} · {formatRate(inflection.value)}</div><div className="audit-copy">{inflection.crossings.length
                ? `${inflection.crossings.length} crossing${inflection.crossings.length === 1 ? "" : "s"}; first at ${inflection.crossings[0]?.date.slice(0, 7)}.`
                : `Not crossed. Closest observation was ${formatRate(inflection.closest.referenceRate)} in ${inflection.closest.date.slice(0, 7)}.`}</div></div>
              <span className="audit-time">{inflection.crossings.length ? "covered" : "gap"}</span>
            </div>)}
          </div>
        </div>
      </section>

      <section className="card" style={{ marginTop: 16 }} aria-labelledby="calibration-title">
        <CardHeader title="Controlled calibration review" caption={`Deterministic metrics reviewed by ${aiMode === "openai" ? "OpenAI" : "the deterministic demo"}; no proposal can change a governed assumption without approval.`} action={<span className="chip chip-follow-up">Human approval required</span>} />
        <div className="card-body">
          {aiBusy === "calibration" && <div className="callout" role="status" style={{ marginBottom: 14 }}>Reviewing deterministic exceptions against the controlled calibration contract…</div>}
          {aiError && <div className="callout warn" role="alert" style={{ marginBottom: 14 }}>{aiError} The deterministic metrics remain available below.</div>}
          <div className="grid grid-3">
            <div>
              <h3 id="calibration-title" className="card-title">Evidence-led proposal</h3>
              <p className="section-copy" style={{ marginTop: 8 }}>{calibrationReview?.performanceSummary ?? `The replay starts ${formatErrorBps(Math.abs(anchorGap))} away from the first observed client rate, while residuals remain directionally consistent. Reconcile the starting-rate vintage before attributing error to beta.`}</p>
            </div>
            <div className="callout warn">
              <strong>Candidate parameter review</strong><br />{calibrationReview?.proposedAdjustments[0] ? <>{calibrationReview.proposedAdjustments[0].parameter}: {JSON.stringify(calibrationReview.proposedAdjustments[0].currentValue)} → {JSON.stringify(calibrationReview.proposedAdjustments[0].suggestedValue)}.<br />Expected effect: {calibrationReview.proposedAdjustments[0].expectedEffect}</> : <>Historical start-rate anchor: {formatRate(product.baseClientRate)} → {formatRate(observedStartRate)}.<br />Expected effect: remove the initial {formatErrorBps(Math.abs(anchorGap))} level gap. Pass-through beta remains unchanged.</>}
            </div>
            <div>
              <div className="kpi-label">Business question</div>
              <p className="section-copy" style={{ marginTop: 8 }}>{calibrationReview?.businessQuestions[0] ?? `Was the October 2023 savings rate measured on the same product population and tier mix as the ${currentRun.snapshot.capturedAt.slice(0, 10)} assumption snapshot?`}</p>
            </div>
          </div>

          {(calibrationDeclined || approvalRequested || followUpCreated) && <div className={`callout ${calibrationDeclined ? "rose" : "success"}`} role="status" data-testid="calibration-status" style={{ marginTop: 16 }}>
            {calibrationDeclined && <><strong>Calibration declined.</strong> Governed assumptions remain unchanged.</>}
            {!calibrationDeclined && approvalRequested && <><strong>Approval requested.</strong> The candidate change is queued for review; no parameter has been applied.</>}
            {followUpCreated && <><br /><strong>Business-owner follow-up created.</strong> Elena Ruiz has been asked to confirm the historical product population and pricing decision.</>}
          </div>}
          {persistenceStatus === "error" && !followUpCreated && <div className="callout warn" role="alert" style={{ marginTop: 16 }}>The business-owner follow-up was not saved. The action remains available to retry.</div>}

          <div className="page-actions" style={{ marginTop: 18, justifyContent: "flex-start" }}>
            <button className="btn btn-ghost" type="button" onClick={declineCalibration} disabled={calibrationDeclined || approvalRequested} data-testid="decline-calibration"><XCircle aria-hidden="true" />Decline suggestion</button>
            <button className="btn btn-success" type="button" onClick={() => { void requestApproval(); }} disabled={calibrationDeclined || approvalRequested} data-testid="apply-calibration"><ShieldCheck aria-hidden="true" />Apply with approval</button>
            <button className="btn btn-primary" type="button" onClick={() => { void createFollowUp(); }} disabled={followUpCreated || persistenceStatus === "saving"} data-testid="create-follow-up"><Send aria-hidden="true" />{followUpCreated ? "Follow-up created" : persistenceStatus === "saving" ? "Saving follow-up…" : persistenceStatus === "error" ? "Retry business owner" : "Ask business owner"}</button>
          </div>
        </div>
      </section>

      <p className="report-footnote"><strong>{SYNTHETIC_LABEL}</strong> {PROTOTYPE_DISCLAIMER}</p>
    </div>
  );
}
