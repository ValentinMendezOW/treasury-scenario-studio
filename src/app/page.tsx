"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight, BookOpenCheck, ChartNoAxesCombined, CheckCircle2, Clock3,
  FileQuestion, FlaskConical, MessageSquareText, Play, ShieldCheck, TrendingDown,
} from "lucide-react";
import { AuditList, CardHeader, PageHeader, StatusChip } from "@/components/primitives";
import { useStudio } from "@/components/studio-provider";
import { formatMoney, formatPercent } from "@/lib/format";
import { history, products } from "@/lib/seeds";
import { backtestRateResponse, backtestVolumeResponse } from "@/lib/engine/backtest";
import { annualBaselineNii, annualNii, productContributions } from "@/lib/studio-model";
import styles from "./executive.module.css";

const pipeline = [
  { href: "/capture", name: "Capture", copy: "Gather business judgment and evidence", icon: MessageSquareText },
  { href: "/hypotheses", name: "Structure", copy: "Review a versioned Hypothesis Book", icon: BookOpenCheck },
  { href: "/scenarios", name: "Scenario", copy: "Translate narrative into factor paths", icon: FlaskConical },
  { href: "/outcomes", name: "Calculate", copy: "Run deterministic product models", icon: ChartNoAxesCombined },
  { href: "/backtest", name: "Validate", copy: "Backtest and route calibration gaps", icon: ShieldCheck },
];

export default function CommandCenterPage() {
  const router = useRouter();
  const { assumptions, currentRun, audit, setSelectedProductId } = useStudio();
  const approved = assumptions.filter((item) => item.status === "approved").length;
  const gaps = assumptions.filter((item) => item.status === "unknown" || item.status === "follow-up" || item.status === "draft").length;
  const readiness = Math.round(100 * assumptions.reduce((sum, item) => sum + (item.status === "approved" ? item.confidence : item.confidence * 0.65), 0) / assumptions.length);
  const baseline = annualBaselineNii(currentRun);
  const scenario = annualNii(currentRun);
  const runPeriod = currentRun.monthlyPortfolio.length === 12 ? "annual" : `${currentRun.monthlyPortfolio.length}-month`;
  const contributions = productContributions(currentRun);
  const executiveDrivers = [...contributions]
    .sort((left, right) => Math.abs(right.change) - Math.abs(left.change))
    .slice(0, 3);
  const maxExecutiveContribution = Math.max(...executiveDrivers.map((item) => Math.abs(item.change)), 1);
  const adverse = contributions.filter((item) => item.change < 0).sort((a, b) => a.change - b.change);
  const maxContribution = Math.max(...contributions.map((item) => Math.abs(item.change)), 1);
  const savingsProduct = currentRun.snapshot.products.find((item) => item.id === "retail-savings");
  const savingsRateSensitivity = currentRun.snapshot.rateSensitivities.find((item) => item.productId === "retail-savings");
  const savingsVolumeSensitivity = currentRun.snapshot.volumeSensitivities.find((item) => item.productId === "retail-savings");
  const rateBacktest = savingsProduct && savingsRateSensitivity ? backtestRateResponse(savingsProduct, savingsRateSensitivity, history.map((point) => ({ date: `${point.month}-01`, referenceRate: point.policyRate, actualClientRate: point.savingsObservedRate }))) : null;
  const highRegimePoints = rateBacktest?.points.filter((point) => point.referenceRate > (savingsRateSensitivity?.upperInflectionRate ?? Infinity)) ?? [];
  const highRegimeBias = highRegimePoints.length ? highRegimePoints.reduce((sum, point) => sum + point.residual, 0) / highRegimePoints.length : null;
  const volumeBacktest = savingsProduct && savingsVolumeSensitivity && rateBacktest ? backtestVolumeResponse(history[0]!.savingsObservedBalance, savingsVolumeSensitivity, history.map((point, index) => ({
    date: `${point.month}-01`,
    offeredRate: rateBacktest.points[index]?.predictedClientRate ?? point.savingsPredictedRate,
    comparisonRate: point.competitorRate,
    actualBalance: point.savingsObservedBalance,
  }))) : null;
  const lowRegimeMonths = rateBacktest?.points.filter((point) => point.referenceRate < (savingsRateSensitivity?.lowerInflectionRate ?? -Infinity)).length ?? 0;
  const productReadiness = new Map(products.map((product) => {
    const rows = assumptions.filter((assumption) => assumption.productId === product.id && assumption.material);
    const status = (["unknown", "rejected", "follow-up", "draft", "approved"] as const)
      .find((candidate) => rows.some((row) => row.status === candidate)) ?? "unknown";
    const confidence = rows.length ? rows.reduce((sum, row) => sum + row.confidence, 0) / rows.length : 0;
    return [product.id, { status, confidence, count: rows.length }];
  }));

  function startDemo() {
    setSelectedProductId("retail-savings");
    router.push("/capture?guided=1&present=1");
  }

  return (
    <div className="page" data-testid="command-center">
      <PageHeader
        eyebrow="Portfolio command center"
        title="From judgment to a number you can defend"
        subtitle="Capture expert knowledge, structure it as governed assumptions, translate scenarios into explicit factor paths, and calculate transparent NII outcomes across the portfolio."
        actions={<><Link className="btn btn-ghost" href="/brief">Open executive brief</Link><button className="btn btn-primary" onClick={startDemo} data-testid="run-guided-demo"><Play aria-hidden="true" />Run the guided demo</button></>}
      />

      <section className={styles.executiveGrid} aria-label="Executive portfolio view">
        <article className={`${styles.executivePanel} ${styles.primaryPanel}`}>
          <p className={styles.messageEyebrow}>01 / Decision and impact</p>
          <h2 className={styles.messageTitle}>
            {currentRun.scenario.name} {scenario < baseline ? "compresses" : "improves"} {runPeriod} earnings.
          </h2>
          <span className={styles.impactValue}>{formatMoney(scenario - baseline)}</span>
          <span className={styles.impactLabel}>NII change versus baseline</span>
          <p className={styles.messageCopy}>
            Use the quantified impact to focus review on the products and assumptions that can change the decision—not on rebuilding the analysis.
          </p>
          <div className={styles.impactComparison} aria-label="Baseline and scenario NII comparison">
            <span>Baseline<strong>{formatMoney(baseline)}</strong></span>
            <span>Scenario<strong>{formatMoney(scenario)}</strong></span>
            <span>Pilot ambition<strong>5 analysts → fewer</strong></span>
          </div>
        </article>

        <article className={styles.executivePanel}>
          <p className={styles.messageEyebrow}>02 / Where it comes from</p>
          <h2 className={styles.messageTitle}>Three products explain the decision.</h2>
          <p className={styles.messageCopy}>Largest absolute product contributions to the selected scenario’s NII change.</p>
          <div className={styles.driverList}>
            {executiveDrivers.map((item) => (
              <div className={styles.driverRow} key={item.productId}>
                <div className={styles.driverHeading}>
                  <span>{item.name}</span>
                  <strong>{formatMoney(item.change)}</strong>
                </div>
                <span className={styles.driverTrack} aria-hidden="true">
                  <span
                    className={`${styles.driverFill} ${item.change < 0 ? styles.driverFillNegative : ""}`}
                    style={{ width: `${Math.max(7, Math.abs(item.change) / maxExecutiveContribution * 100)}%` }}
                  />
                </span>
              </div>
            ))}
          </div>
          <Link className={styles.messageLink} href="/outcomes">Explain the outcome <ArrowRight aria-hidden="true" /></Link>
        </article>

        <article className={styles.executivePanel}>
          <p className={styles.messageEyebrow}>03 / Why it is trusted</p>
          <h2 className={styles.messageTitle}>The result is governed, reproducible, and reviewable.</h2>
          <ul className={styles.proofList}>
            <li className={styles.proofItem}>
              <span className={styles.proofIcon}><CheckCircle2 aria-hidden="true" /></span>
              <span><strong><span>6 / 6</span> products calculated</strong>Every product rolls into one reconciled portfolio result.</span>
            </li>
            <li className={styles.proofItem}>
              <span className={styles.proofIcon}><BookOpenCheck aria-hidden="true" /></span>
              <span><strong>{approved} approved assumptions</strong>{gaps} items remain visibly routed for human review.</span>
            </li>
            <li className={styles.proofItem}>
              <span className={styles.proofIcon}><ShieldCheck aria-hidden="true" /></span>
              <span><strong>{readiness}% evidence-weighted readiness</strong>Scenario paths and assumptions are locked with every run.</span>
            </li>
          </ul>
          <Link className={styles.messageLink} href="/hypotheses">Review the Hypothesis Book <ArrowRight aria-hidden="true" /></Link>
        </article>
      </section>

      <section className={`card card-pad ${styles.belowFold}`} aria-labelledby="workflow-title">
        <div className={styles.workflowHeader}>
          <div><h2 id="workflow-title" className="section-title" style={{ marginBottom: 3 }}>The scenario-intelligence chain</h2><p className="card-caption">A faster path from business judgment to a broader, traceable scenario set.</p></div>
          <span className="chip chip-live">Portfolio online</span>
        </div>
        <div className="pipeline">
          {pipeline.map(({ href, name, copy, icon: Icon }, index) => (
            <Link className="pipeline-step" href={href} key={name}>
              <span className="pipeline-icon"><Icon aria-hidden="true" /></span>
              <span className="pipeline-text">
                <span className="pipeline-index">0{index + 1}</span>
                <span className="pipeline-name">{name}</span>
                <span className="pipeline-copy">{copy}</span>
              </span>
            </Link>
          ))}
        </div>
      </section>

      <section className="grid grid-3" style={{ marginTop: 16 }}>
        <div className="card span-2">
          <CardHeader title="Portfolio readiness" caption="Material assumptions by product, with governed status and evidence confidence." action={<Link href="/hypotheses" className="btn btn-ghost">Review book <ArrowRight aria-hidden="true" /></Link>} />
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Product</th><th>Classification</th><th className="num">Balance</th><th>Owner</th><th>Status</th><th className="num">Confidence</th></tr></thead>
              <tbody>{products.map((product) => {
                const governed = productReadiness.get(product.id)!;
                return <tr key={product.id}><td><Link className="table-link" href="/hypotheses">{product.shortName}</Link><div className="table-sub">{governed.count} current material assumptions</div></td><td>{product.side === "asset" ? "Asset" : "Liability"} · {product.rateType}</td><td className="num">{formatMoney(product.balance)}</td><td>{product.owner.split(" · ")[0]}<div className="table-sub">{product.owner.split(" · ")[1]}</div></td><td><StatusChip status={governed.status} /></td><td className="num">{formatPercent(governed.confidence)}</td></tr>;
              })}</tbody>
            </table>
          </div>
        </div>
        <div className="card">
            <CardHeader title="Latest run · largest impacts" caption={`${currentRun.monthlyPortfolio.length}-month NII delta by product.`} />
            <div className="card-body">
              {contributions.map((item) => <div key={item.productId} style={{ marginBottom: 13 }}><div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, marginBottom: 6 }}><span>{item.name}</span><strong style={{ color: item.change < 0 ? "var(--danger)" : "var(--green)" }}>{formatMoney(item.change)}</strong></div><div className="progress-track"><div className="progress-fill" style={{ width: `${Math.max(4, Math.abs(item.change) / maxContribution * 100)}%`, background: item.change < 0 ? "var(--rose)" : "var(--teal)" }} /></div></div>)}
            </div>
          </div>
      </section>

      <section className="grid grid-3" style={{ marginTop: 16 }}>
        <div className="card">
          <CardHeader title="Highest-risk assumptions" caption="Material items with low confidence or incomplete approval." />
          <div className="card-body">
            {assumptions.filter((item) => item.status !== "approved").sort((a, b) => a.confidence - b.confidence).slice(0, 4).map((item) => <div className="audit-item" key={item.id}><FileQuestion size={13} color="var(--amber)" /><div><div className="audit-title">{products.find((product) => product.id === item.productId)?.shortName} · {item.field}</div><div className="audit-copy">{item.source}</div></div><strong className="audit-time">{formatPercent(item.confidence)}</strong></div>)}
          </div>
        </div>
        <div className="card">
          <CardHeader title="Backtest exceptions" caption="Observed behavior outside modeled tolerance." action={<Link href="/backtest" className="btn btn-ghost">Open lab</Link>} />
          <div className="card-body">
            {rateBacktest && <div className="callout warn"><strong>Savings · rate replay</strong><br />MAE is {Math.round(rateBacktest.metrics.mae * 10_000)} bp across {rateBacktest.metrics.observationCount} synthetic months{highRegimeBias === null ? "; the upper regime has no observations." : `; upper-regime mean bias is ${Math.round(highRegimeBias * 10_000)} bp.`}</div>}
            {volumeBacktest && <div className="audit-item"><TrendingDown size={13} color="var(--rose)" /><div><div className="audit-title">Savings volume response</div><div className="audit-copy">Replay MAE is {formatMoney(volumeBacktest.metrics.mae)} across the same observed window.</div></div><span className="audit-time">review</span></div>}
            <div className="audit-item"><Clock3 size={13} color="var(--amber)" /><div><div className="audit-title">Lower-inflection coverage</div><div className="audit-copy">{lowRegimeMonths ? `${lowRegimeMonths} observations cover the low-beta region.` : "No observations reach the low-beta region; retain as a judgment gap."}</div></div><span className="audit-time">{lowRegimeMonths ? "covered" : "gap"}</span></div>
          </div>
        </div>
        <div className="card">
          <CardHeader title="Recent audit activity" caption="Immutable review and run events." />
          <div className="card-body"><AuditList records={audit} limit={4} /></div>
        </div>
      </section>

      <section className={`card card-pad ${styles.nextHorizon}`}>
        <div><p className="eyebrow" style={{ marginBottom: 5 }}>Next horizon</p><h2 className="section-title" style={{ marginBottom: 4 }}>Extend the same governed chain to liquidity and CCAR</h2><p className="section-copy" style={{ marginBottom: 0 }}>Reuse evidence, scenario lineage, snapshots, and deterministic attribution while adding cash-flow and capital engines.</p></div>
        <div className={styles.nextHorizonTags}><span className="chip chip-draft">Liquidity · planned</span><span className="chip chip-draft">CCAR · planned</span></div>
      </section>

      {adverse[0] && <p className="chart-summary">Largest adverse product is {adverse[0].name} with a change of {formatMoney(adverse[0].change)}.</p>}
    </div>
  );
}
