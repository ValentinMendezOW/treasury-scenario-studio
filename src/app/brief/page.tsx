"use client";

import { Download, FileJson2, Printer } from "lucide-react";
import { KpiCard, PageHeader } from "@/components/primitives";
import { useStudio } from "@/components/studio-provider";
import {
  FactorPathChart,
  NiiComparisonChart,
  ProductContributionChart,
  TornadoChart,
} from "@/components/visualizations";
import { backtestRateResponse } from "@/lib/engine/backtest";
import { downloadFile, formatMoney, formatPercent, formatRate } from "@/lib/format";
import { serializeSelectedRunCsv } from "@/lib/selected-run-export";
import {
  annualBaselineNii,
  annualNii,
  productContributions,
  sensitivityResults,
} from "@/lib/studio-model";
import { history, PROTOTYPE_DISCLAIMER, riskFactors, SYNTHETIC_LABEL } from "@/lib/seeds";

function formatErrorBps(value: number) {
  return `${Math.round(value * 10_000)} bp`;
}

export default function ExecutiveBriefPage() {
  const { currentRun, notify } = useStudio();
  const scenarioName = currentRun.scenario.name;
  const narrative = currentRun.scenario.narrative;
  const runHorizon = currentRun.monthlyPortfolio.length;

  const baselineNii = annualBaselineNii(currentRun);
  const scenarioNii = annualNii(currentRun);
  const niiDelta = scenarioNii - baselineNii;
  const contributions = productContributions(currentRun);
  const rankedContributions = [...contributions].sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
  const topDriver = rankedContributions[0];
  const latestPortfolio = currentRun.monthlyPortfolio.at(-1);

  const confirmedPathRows = [...currentRun.confirmedFactorPaths
    .reduce((grouped, path) => {
      const current = grouped.get(path.riskFactorId) ?? { id: path.riskFactorId, unit: path.unit, sourceSentence: path.sourceSentence, points: [] as Array<{ period: number; value: number }> };
      current.points.push({ period: path.month, value: path.value });
      grouped.set(path.riskFactorId, current);
      return grouped;
    }, new Map<string, { id: string; unit: string; sourceSentence: string; points: Array<{ period: number; value: number }> }>()).values()];
  const factorSeries = confirmedPathRows.filter((row) => row.unit === "%").map((row) => ({
    id: row.id,
    label: riskFactors.find((factor) => factor.id === row.id)?.name ?? row.id,
    points: row.points,
  }));

  const sensitivities = sensitivityResults(currentRun).slice(0, 5);
  const gaps = currentRun.snapshot.productAssumptions
    .filter((assumption) => assumption.status !== "approved" || assumption.confidence < 0.8)
    .sort((a, b) => a.confidence - b.confidence);
  const confirmedDrafts = new Map((currentRun.snapshot.confirmedDraftAssumptions ?? [])
    .map((confirmation) => [`${confirmation.id}|${confirmation.version}`, confirmation]));

  const savingsProduct = currentRun.snapshot.products.find((product) => product.id === "retail-savings");
  const savingsSensitivity = currentRun.snapshot.rateSensitivities.find((item) => item.productId === "retail-savings");
  const backtest = savingsProduct && savingsSensitivity
    ? backtestRateResponse(
      savingsProduct,
      savingsSensitivity,
      history.map((point) => ({ date: `${point.month}-01`, referenceRate: point.policyRate, actualClientRate: point.savingsObservedRate })),
    )
    : null;
  const largestResidual = backtest?.points.reduce((largest, point) =>
    Math.abs(point.residual) > Math.abs(largest.residual) ? point : largest,
  );

  function exportCsv() {
    downloadFile(`${currentRun.run.id.toLowerCase()}-scenario-results.csv`, serializeSelectedRunCsv(currentRun, SYNTHETIC_LABEL), "text/csv;charset=utf-8");
    notify(`CSV exported for ${currentRun.run.id}.`);
  }

  function exportJson() {
    const payload = {
      syntheticDataNotice: SYNTHETIC_LABEL,
      prototypeDisclaimer: PROTOTYPE_DISCLAIMER,
      scenario: { name: scenarioName, narrative },
      confirmedFactorPaths: confirmedPathRows,
      selectedRun: currentRun,
    };
    downloadFile(`${currentRun.run.id.toLowerCase()}-scenario-results.json`, JSON.stringify(payload, null, 2), "application/json;charset=utf-8");
    notify(`JSON exported for ${currentRun.run.id}.`);
  }

  return (
    <div className="page" data-testid="executive-brief">
      <div className="no-print">
        <PageHeader
          eyebrow="Executive brief"
          title="A printable record of the selected run"
          subtitle="Every number below is sourced from the immutable run result or a clearly labeled deterministic sensitivity and backtest."
          actions={<>
            <button className="btn btn-ghost" type="button" onClick={exportCsv} data-testid="export-csv"><Download aria-hidden="true" />Export CSV</button>
            <button className="btn btn-ghost" type="button" onClick={exportJson} data-testid="export-json"><FileJson2 aria-hidden="true" />Export JSON</button>
            <button className="btn btn-primary" type="button" onClick={() => window.print()} data-testid="print-brief"><Printer aria-hidden="true" />Print / Save PDF</button>
          </>}
        />
      </div>

      <article className="report-sheet" aria-label={`${scenarioName} executive brief`}>
        <header className="report-cover">
          <p className="report-kicker">Treasury Scenario Studio · Executive brief</p>
          <h1 className="report-title">{scenarioName}</h1>
          <p className="report-subtitle">{runHorizon}-month interest-rate and net-interest-income sensitivity · six-product synthetic USD portfolio</p>
          <p className="report-meta">{currentRun.run.id} · Scenario v{currentRun.scenarioVersion} · {currentRun.run.assumptionSnapshotVersion} · {currentRun.run.engineVersion}<br />{SYNTHETIC_LABEL}</p>
        </header>

        <div className="report-body">
          <section aria-labelledby="executive-readout-title">
            <p className="eyebrow">Selected-run readout</p>
            <h2 id="executive-readout-title" className="section-title">Calculated impact at a glance</h2>
            <p className="section-copy"><strong>Calculated fact:</strong> the selected scenario changes {runHorizon}-month portfolio NII by <strong>{formatMoney(niiDelta)}</strong> versus baseline, producing <strong>{formatMoney(scenarioNii)}</strong> of scenario NII. {topDriver && <>The largest absolute product driver is <strong>{topDriver.name}</strong> at <strong>{formatMoney(topDriver.change)}</strong>.</>}</p>
            <p className="section-copy"><strong>Interpretation:</strong> the result is most exposed to the repricing and balance behavior of the largest product contributors shown below. It is a sensitivity result, not a probability-weighted forecast.</p>
            <div className="grid grid-4" style={{ marginTop: 16 }}>
              <KpiCard label="Baseline NII" value={formatMoney(baselineNii)} foot={`${runHorizon}-month deterministic baseline`} />
              <KpiCard label="Scenario NII" value={formatMoney(scenarioNii)} foot="Selected run result" />
              <KpiCard label="NII change" value={formatMoney(niiDelta)} foot={`${formatPercent(baselineNii ? niiDelta / Math.abs(baselineNii) : 0, 1)} vs baseline`} trend={niiDelta >= 0 ? "good" : "bad"} />
              <KpiCard label="Ending balance" value={formatMoney(latestPortfolio?.closingBalance ?? 0)} foot={`Month ${latestPortfolio?.month ?? "—"} portfolio`} />
            </div>
          </section>

          <section className="report-section" aria-labelledby="narrative-title">
            <h2 id="narrative-title">Scenario narrative</h2>
            <div className="callout rose"><strong>Business input</strong><br />{narrative}</div>
          </section>

          <section className="report-section" aria-labelledby="paths-title">
            <h2 id="paths-title">Confirmed factor paths consumed by the run</h2>
            <p className="section-copy">Paths below are the confirmed monthly inputs consumed by {currentRun.run.id}; they are not decorative or independently modeled values.</p>
            <FactorPathChart series={factorSeries} height={245} />
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Factor</th><th className="num">Start</th><th className="num">End</th><th className="num">Change</th><th className="num">Months</th></tr></thead>
                <tbody>{confirmedPathRows.map((series) => {
                  const start = series.points[0]?.value ?? 0;
                  const end = series.points.at(-1)?.value ?? 0;
                  const isRate = series.unit === "%";
                  return <tr key={series.id}><td>{riskFactors.find((factor) => factor.id === series.id)?.name ?? series.id}<div className="table-sub">{series.sourceSentence}</div></td><td className="num">{isRate ? formatRate(start) : start.toFixed(2)}</td><td className="num">{isRate ? formatRate(end) : end.toFixed(2)}</td><td className="num">{isRate ? `${Math.round((end - start) * 10_000)} bp` : (end - start).toFixed(2)}</td><td className="num">{series.points.length}</td></tr>;
                })}</tbody>
              </table>
            </div>
          </section>

          <section className="report-section" aria-labelledby="impact-title">
            <h2 id="impact-title">Portfolio impact and attribution</h2>
            <NiiComparisonChart data={currentRun.monthlyPortfolio.map((month) => ({ month: month.month, baselineNii: month.baselineNii, scenarioNii: month.scenarioNii }))} height={235} />
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Bridge component</th><th className="num">{runHorizon}-month value</th><th>Definition</th></tr></thead>
                <tbody>
                  <tr><td>Baseline NII</td><td className="num">{formatMoney(currentRun.attribution.baselineNii)}</td><td>Unshocked balances and rates</td></tr>
                  <tr><td>Price effect</td><td className="num">{formatMoney(currentRun.attribution.priceEffect)}</td><td>Rate change on baseline volume</td></tr>
                  <tr><td>Volume effect</td><td className="num">{formatMoney(currentRun.attribution.volumeEffect)}</td><td>Balance change at baseline rate</td></tr>
                  <tr><td>Interaction</td><td className="num">{formatMoney(currentRun.attribution.interactionEffect)}</td><td>Joint price-and-volume effect</td></tr>
                  <tr><td><strong>Scenario NII</strong></td><td className="num"><strong>{formatMoney(currentRun.attribution.scenarioNii)}</strong></td><td>Reconciled deterministic result</td></tr>
                </tbody>
              </table>
            </div>
          </section>

          <section className="report-section" aria-labelledby="drivers-title">
            <h2 id="drivers-title">Top product drivers</h2>
            <ProductContributionChart data={contributions.map((item) => ({ product: item.name, contribution: item.change }))} height={270} />
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Rank</th><th>Product</th><th className="num">Baseline NII</th><th className="num">Scenario NII</th><th className="num">Change</th></tr></thead>
                <tbody>{rankedContributions.slice(0, 4).map((item, index) => <tr key={item.productId}><td>{index + 1}</td><td>{item.name}</td><td className="num">{formatMoney(item.baseline)}</td><td className="num">{formatMoney(item.scenario)}</td><td className="num"><strong>{formatMoney(item.change)}</strong></td></tr>)}</tbody>
              </table>
            </div>
          </section>

          <section className="report-section" aria-labelledby="sensitivities-title">
            <h2 id="sensitivities-title">Key assumption sensitivities</h2>
            <p className="section-copy">One-at-a-time deterministic shocks to each product’s middle beta; all other snapshot inputs are held constant. These are sensitivities, not recommended calibrations.</p>
            <TornadoChart
              data={sensitivities.map((item) => ({ label: item.name, downside: item.low, upside: item.high }))}
              height={250}
              downsideLabel="β − 0.10"
              upsideLabel="β + 0.10"
            />
          </section>

          <section className="report-section" aria-labelledby="gaps-title">
            <h2 id="gaps-title">Confidence and data gaps</h2>
            <p className="section-copy">{gaps.length} of {currentRun.snapshot.productAssumptions.length} snapshotted assumptions are unapproved or below 80% confidence. Highest-priority items are shown first.</p>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Product</th><th>Assumption</th><th>Status</th><th className="num">Confidence</th><th>Evidence</th></tr></thead>
                <tbody>{gaps.slice(0, 8).map((gap) => {
                  const confirmation = confirmedDrafts.get(`${gap.id}|${gap.version}`);
                  return <tr key={gap.id}>
                  <td>{currentRun.snapshot.products.find((product) => product.id === gap.productId)?.name ?? gap.productId}</td>
                  <td>{gap.assumptionType}</td><td><span className={`chip chip-${gap.status}`}>{confirmation ? "draft · confirmed for run" : gap.status}</span></td><td className="num">{formatPercent(gap.confidence)}</td><td>{gap.sourceReference}{confirmation && <div className="table-sub">Confirmed by {confirmation.confirmedBy} at {confirmation.confirmedAt}</div>}</td>
                </tr>;
                })}</tbody>
              </table>
            </div>
          </section>

          <section className="report-section" aria-labelledby="backtest-title">
            <h2 id="backtest-title">Backtest observations</h2>
            {backtest ? <div className="grid grid-4">
              <KpiCard label="Savings rate MAE" value={formatErrorBps(backtest.metrics.mae)} foot={`${backtest.metrics.observationCount} synthetic months`} />
              <KpiCard label="Savings rate RMSE" value={formatErrorBps(backtest.metrics.rmse)} foot="Actual minus engine prediction" />
              <KpiCard label="Direction" value={formatPercent(backtest.metrics.directionalAccuracy)} foot="Month-to-month accuracy" />
              <KpiCard label="Largest residual" value={formatErrorBps(Math.abs(largestResidual?.residual ?? 0))} foot={largestResidual?.date.slice(0, 7) ?? "No observation"} />
            </div> : <div className="callout warn">Savings backtest inputs were not present in this run snapshot.</div>}
            <p className="section-copy" style={{ marginTop: 12 }}>Observed residuals contain a persistent starting-level difference. The lower 2.50% inflection point is outside the historical window, so low-regime behavior remains a business-judgment assumption. Calibration proposals require explicit approval and are never applied by the backtest.</p>
          </section>

          <section className="report-section" aria-labelledby="method-title">
            <h2 id="method-title">Methodology note and reproducibility</h2>
            <div className="grid grid-2">
              <div className="callout"><strong>Calculation boundary</strong><br />Rates, balances, interest, NII, attribution, sensitivities, and backtest metrics are calculated by the deterministic TypeScript engine. AI may summarize or propose; it does not calculate these results.</div>
              <div className="callout success"><strong>Immutable run context</strong><br />This brief and both exports read {currentRun.run.id}, scenario version {currentRun.scenarioVersion}, and assumption snapshot {currentRun.run.assumptionSnapshotVersion}. Current assumption edits do not rewrite this result. {confirmedDrafts.size} exact draft version{confirmedDrafts.size === 1 ? " was" : "s were"} explicitly confirmed for this run.</div>
            </div>
            <div className="table-wrap" style={{ marginTop: 14 }}>
              <table className="data-table">
                <tbody>
                  <tr><th>Run ID</th><td>{currentRun.run.id}</td><th>Status</th><td>{currentRun.run.status}</td></tr>
                  <tr><th>Scenario ID</th><td>{currentRun.run.scenarioId}</td><th>Scenario version</th><td>{currentRun.scenarioVersion}</td></tr>
                  <tr><th>Assumption snapshot</th><td>{currentRun.run.assumptionSnapshotVersion}</td><th>Captured</th><td>{currentRun.snapshot.capturedAt}</td></tr>
                  <tr><th>Engine version</th><td>{currentRun.run.engineVersion}</td><th>Completed</th><td>{currentRun.run.completedAt ?? "—"}</td></tr>
                </tbody>
              </table>
            </div>
          </section>

          <footer className="report-footnote">
            <strong>{SYNTHETIC_LABEL}</strong><br />{PROTOTYPE_DISCLAIMER}<br />This prototype contains no real bank, customer, counterparty, or employee data. Results are scenario sensitivities based on illustrative assumptions and must not be used as approved forecasts or decisions.
          </footer>
        </div>
      </article>
    </div>
  );
}
