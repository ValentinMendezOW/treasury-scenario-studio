"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createPortal } from "react-dom";
import {
  ArrowRight, Bot, Database, ExternalLink, LoaderCircle, MessageSquareText,
  RefreshCw, RotateCcw, SendHorizontal, ShieldCheck, X,
} from "lucide-react";
import { FormEvent, KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import type {
  ScenarioCopilotFact,
  ScenarioCopilotRequest,
  ScenarioCopilotResponse,
} from "@/lib/ai/contracts";
import { formatMoney, formatPercent, formatRate } from "@/lib/format";
import { products, riskFactors, SYNTHETIC_LABEL } from "@/lib/seeds";
import { portfolioNiiChange, productContributions } from "@/lib/studio-model";
import { useStudio } from "@/components/studio-provider";
import styles from "./scenario-copilot.module.css";

type CopilotPage = ScenarioCopilotRequest["page"];
type NextAction = ScenarioCopilotResponse["nextActions"][number];

interface ThreadMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  historyContent?: string;
  response?: ScenarioCopilotResponse;
  facts?: ScenarioCopilotFact[];
}

interface PendingRequest {
  message: string;
  page: CopilotPage;
  history: ScenarioCopilotRequest["history"];
  facts: ScenarioCopilotFact[];
}

const pageLabels: Record<CopilotPage, string> = {
  "/": "Command center",
  "/capture": "Capture",
  "/hypotheses": "Hypothesis Book",
  "/scenarios": "Scenario Studio",
  "/outcomes": "Outcomes",
  "/backtest": "Backtest Lab",
  "/brief": "Executive brief",
  "/setup": "Setup status",
};

const quickPrompts: Record<CopilotPage, string[]> = {
  "/": [
    "What should I pay attention to first?",
    "Where does the result come from?",
    "How do I trace this decision?",
  ],
  "/capture": [
    "Which judgment still needs an owner review?",
    "What evidence supports the selected product?",
    "How does this feed the model?",
  ],
  "/hypotheses": [
    "Which material assumptions need review?",
    "Show me the weakest evidence link.",
    "Challenge this product's pricing and volume logic.",
  ],
  "/scenarios": [
    "Summarize the confirmed factor paths.",
    "Which scenario choices require judgment?",
    "How does this scenario reach the engine?",
  ],
  "/outcomes": [
    "What is the decision takeaway?",
    "Which products drive the outcome?",
    "Trace this result to its inputs.",
  ],
  "/backtest": [
    "What does validation say?",
    "Where is calibration still needed?",
    "What remains a human decision?",
  ],
  "/brief": [
    "Give me the executive takeaway.",
    "What should a reviewer challenge?",
    "Show me the audit trail.",
  ],
  "/setup": [
    "Is the AI connection live?",
    "What works offline?",
    "Where are calculations performed?",
  ],
};

const headlineCopy: Record<ScenarioCopilotResponse["headlineCode"], string> = {
  "page-context": "Current page, in context",
  "assumptions-to-review": "Judgments that need review",
  "scenario-ready": "Scenario context",
  "drivers-and-impact": "Results and validation",
  "methodology-and-controls": "How the result is controlled",
  "evidence-trace": "Trace the decision",
  "next-best-action": "Recommended next step",
  "more-context-needed": "One detail is missing",
  "outside-prototype-scope": "Outside this prototype",
};

const answerCopy: Record<ScenarioCopilotResponse["answerCode"], string> = {
  "context-summary": "Here is the governed context available on this screen. The fact cards below are copied from the current application state.",
  "assumption-review": "Material judgment remains a proposal until a person reviews its evidence, status, and owner. The cited facts show what is recorded now.",
  "scenario-review": "The facts below describe the last completed, human-confirmed scenario. Confirm material ambiguities and rerun after changing a draft.",
  "result-explanation": "The deterministic run and validation state supply the outcome, product drivers, and calibration status below. I am interpreting stored outputs; I did not calculate or alter them.",
  "methodology-explanation": "The scenario engine—not this copilot—calculates rates, balances, interest, attribution, and NII from the frozen run inputs.",
  "traceability-explanation": "Follow the cited facts from scenario and assumption snapshot to the deterministic result. Each source link opens the governed screen.",
  "navigation-guidance": "The suggested step below opens the part of the workflow that best answers this question.",
  "clarification-needed": "I need a more specific question or a relevant governed fact before I can answer without inventing detail.",
  "out-of-scope": "This prototype covers interest-rate and NII sensitivity using synthetic data. It does not provide approved pricing, liquidity, capital, CCAR, or regulatory decisions.",
};

const nextActionCopy: Record<NextAction, { label: string; href: CopilotPage }> = {
  "open-capture": { label: "Review captured judgment", href: "/capture" },
  "open-hypotheses": { label: "Open the Hypothesis Book", href: "/hypotheses" },
  "open-scenarios": { label: "Inspect scenario paths", href: "/scenarios" },
  "open-outcomes": { label: "See deterministic outcomes", href: "/outcomes" },
  "open-backtest": { label: "Review validation evidence", href: "/backtest" },
  "open-brief": { label: "Open the executive brief", href: "/brief" },
};

const copilotPages = new Set(Object.keys(pageLabels));
const intents = new Set(["assumptions", "scenario", "results", "methodology", "traceability", "navigation", "out-of-scope"]);
const responseCodes = {
  assumptions: ["assumptions-to-review", "assumption-review"],
  scenario: ["scenario-ready", "scenario-review"],
  results: ["drivers-and-impact", "result-explanation"],
  methodology: ["methodology-and-controls", "methodology-explanation"],
  traceability: ["evidence-trace", "traceability-explanation"],
  navigation: ["next-best-action", "navigation-guidance"],
} as const;
const actionsByIntent: Record<ScenarioCopilotResponse["intent"], readonly NextAction[]> = {
  assumptions: ["open-capture", "open-hypotheses"],
  scenario: ["open-scenarios"],
  results: ["open-outcomes", "open-backtest"],
  methodology: ["open-brief"],
  traceability: ["open-hypotheses", "open-brief"],
  navigation: Object.keys(nextActionCopy) as NextAction[],
  "out-of-scope": [],
};

function clean(value: string, maximum = 360) {
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, maximum);
}

function normalizePage(pathname: string): CopilotPage {
  return copilotPages.has(pathname) ? pathname as CopilotPage : "/";
}

function fact(input: ScenarioCopilotFact): ScenarioCopilotFact {
  return {
    ...input,
    label: clean(input.label, 100),
    statement: clean(input.statement, 360),
    source: clean(input.source, 120),
  };
}

function assumptionValue(value: number, textValue: string | undefined, unit: string) {
  if (textValue) return textValue;
  if (unit === "%") return formatRate(value);
  if (unit === "x") return `${value.toFixed(2)}×`;
  return `${value.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${unit}`;
}

function factorValue(value: number, unit: string) {
  if (unit === "%") return formatRate(value);
  return `${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}${unit === "index" ? " index" : ` ${unit}`}`;
}

function buildFacts(page: CopilotPage, studio: ReturnType<typeof useStudio>): ScenarioCopilotFact[] {
  const {
    aiMode, assumptions, businessFollowUps, calibrationReview, currentRun,
    evidenceDocuments, interviewComplete, persistenceStatus,
    selectedProductId,
  } = studio;
  const selectedProduct = products.find((product) => product.id === selectedProductId) ?? products[0];
  const approved = assumptions.filter((item) => item.status === "approved").length;
  const needsReview = assumptions.filter((item) => item.status !== "approved").length;
  const runSource = `Deterministic run ${currentRun.run.id}`;
  const contributions = productContributions(currentRun);
  const shared: ScenarioCopilotFact[] = [
    fact({
      id: "scenario.current",
      kind: "scenario",
      label: "Scenario in force",
      statement: `${currentRun.scenario.name} spans ${currentRun.scenario.horizonMonths} months and is ${currentRun.scenario.status}.`,
      source: `Scenario version ${currentRun.scenarioVersion}`,
      href: "/scenarios",
    }),
    fact({
      id: "trace.run-lineage",
      kind: "traceability",
      label: "Frozen run lineage",
      statement: `Run ${currentRun.run.id} uses assumption snapshot ${currentRun.run.assumptionSnapshotVersion} and engine ${currentRun.run.engineVersion}.`,
      source: runSource,
      href: "/outcomes",
    }),
    fact({
      id: "method.engine-boundary",
      kind: "methodology",
      label: "Calculation boundary",
      statement: `The deterministic ${currentRun.run.engineVersion} engine calculates rates, balances, interest, attribution, and NII; Scenario Copilot only interprets supplied facts.`,
      source: "Prototype control design",
      href: "/brief",
    }),
    fact({
      id: "status.synthetic-data",
      kind: "status",
      label: "Demonstration boundary",
      statement: SYNTHETIC_LABEL,
      source: "Prototype disclaimer",
      href: "/setup",
    }),
  ];

  const governance: ScenarioCopilotFact[] = [
    fact({
      id: "assumption.review-status",
      kind: "assumption",
      label: "Assumption review status",
      statement: `${approved} of ${assumptions.length} current assumptions are approved; ${needsReview} still require review.`,
      source: "Current Hypothesis Book",
      href: "/hypotheses",
    }),
    ...assumptions
      .filter((item) => selectedProductId === "all" || item.productId === selectedProduct.id)
      .sort((left, right) => Number(left.status === "approved") - Number(right.status === "approved") || left.confidence - right.confidence)
      .map((item) => fact({
        id: `assumption.${item.id}`,
        kind: "assumption",
        label: `${products.find((product) => product.id === item.productId)?.shortName ?? item.productId} · ${item.field}`,
        statement: `${item.field} is ${assumptionValue(item.value, item.textValue, item.unit)}, with ${item.status} status and ${formatPercent(item.confidence)} evidence confidence. Owner: ${item.owner}.`,
        source: `${item.source} · ${item.evidence}`,
        href: "/hypotheses",
      })),
  ];

  const productLogic: ScenarioCopilotFact[] = [
    fact({
      id: `assumption.${selectedProduct.id}.pricing-scope`,
      kind: "assumption",
      label: `${selectedProduct.shortName} pricing scope`,
      statement: selectedProduct.pricingScope === "new-production-only"
        ? "Pricing assumptions apply to new production only; the existing contractual book retains its recorded coupon."
        : selectedProduct.pricingScope === "new-and-renewal"
          ? "Pricing assumptions apply to new and renewed balances; weighted maturity and lag govern how they enter the modeled book."
          : "Pricing assumptions apply to the modeled outstanding book.",
      source: selectedProduct.provenance,
      href: "/hypotheses",
    }),
    fact({
      id: `assumption.${selectedProduct.id}.rate-logic`,
      kind: "assumption",
      label: `${selectedProduct.shortName} rate relationship`,
      statement: selectedProduct.competitorRelationship,
      source: selectedProduct.source,
      href: "/hypotheses",
    }),
    fact({
      id: `assumption.${selectedProduct.id}.volume-logic`,
      kind: "assumption",
      label: `${selectedProduct.shortName} volume relationship`,
      statement: selectedProduct.side === "liability"
        ? "Deposit volume increases as its own offered client rate rises, holding competitor offers constant. Balances decrease when competitor offers become more attractive. The engine uses the change in client-rate advantage versus competitors, with a bounded and lagged response."
        : selectedProduct.rateType === "fixed"
          ? "Higher offered mortgage rates reduce demand for new loans. The existing fixed-coupon book has a separate prepayment/runoff relationship: higher prepayment index reduces retained balances, while slower prepayments may retain more balances as market rates rise. New-production flow is not yet an engine input."
          : "Lending volume decreases as the actual client borrowing rate rises, with contractual caps and floors applied first. The response to client-rate change is bounded and lagged.",
      source: selectedProduct.provenance,
      href: "/hypotheses",
    }),
  ];

  const resultFacts: ScenarioCopilotFact[] = [
    fact({
      id: "result.nii-change",
      kind: "result",
      label: "NII change versus baseline",
      statement: `${currentRun.scenario.horizonMonths}-month scenario NII changes by ${formatMoney(portfolioNiiChange(currentRun))} versus baseline.`,
      source: runSource,
      href: "/outcomes",
    }),
    fact({
      id: "result.scenario-nii",
      kind: "result",
      label: "Scenario NII",
      statement: `${currentRun.scenario.horizonMonths}-month scenario NII is ${formatMoney(currentRun.attribution.scenarioNii)}.`,
      source: runSource,
      href: "/outcomes",
    }),
    fact({
      id: "result.baseline-nii",
      kind: "result",
      label: "Baseline NII",
      statement: `${currentRun.scenario.horizonMonths}-month baseline NII is ${formatMoney(currentRun.attribution.baselineNii)}.`,
      source: runSource,
      href: "/outcomes",
    }),
    fact({
      id: "result.attribution",
      kind: "result",
      label: "NII attribution",
      statement: `Price effect is ${formatMoney(currentRun.attribution.priceEffect)}, volume effect is ${formatMoney(currentRun.attribution.volumeEffect)}, and interaction effect is ${formatMoney(currentRun.attribution.interactionEffect)}.`,
      source: runSource,
      href: "/outcomes",
    }),
    ...contributions.map((item) => fact({
      id: `result.product.${item.productId}`,
      kind: "result",
      label: `${item.name} contribution`,
      statement: `${item.name} contributes ${formatMoney(item.change)} versus its baseline over the selected horizon.`,
      source: runSource,
      href: "/outcomes",
    })),
  ];

  const horizon = currentRun.scenario.horizonMonths;
  const factorFacts = currentRun.confirmedFactorPaths
    .filter((path) => path.month === horizon)
    .map((path) => {
      const definition = riskFactors.find((item) => item.id === path.riskFactorId);
      return fact({
        id: `scenario.factor.${path.riskFactorId}`,
        kind: "scenario",
        label: definition?.name ?? path.riskFactorId,
        statement: `The confirmed month ${horizon} value is ${factorValue(path.value, path.unit)}.`,
        source: path.sourceSentence,
        href: "/scenarios",
      });
    });

  const routeFacts: Record<CopilotPage, ScenarioCopilotFact[]> = {
    "/": [...resultFacts, governance[0] ? [governance[0]] : []].flat(),
    "/capture": [
      fact({
        id: "capture.selected-product",
        kind: "status",
        label: "Interview focus",
        statement: `${selectedProduct.name} is selected. The guided interview is ${interviewComplete ? "complete" : "in progress"}, with ${evidenceDocuments.length} attached evidence documents.`,
        source: selectedProduct.provenance,
        href: "/capture",
      }),
      ...governance,
    ],
    "/hypotheses": [...productLogic, ...governance],
    "/scenarios": [
      fact({
        id: "scenario.narrative",
        kind: "scenario",
        label: "Last completed scenario",
        statement: currentRun.scenario.narrative,
        source: `${runSource} · human-confirmed paths`,
        href: "/scenarios",
      }),
      ...factorFacts,
    ],
    "/outcomes": resultFacts,
    "/backtest": [
      ...governance.slice(0, 2),
      fact({
        id: "result.calibration-review",
        kind: "result",
        label: "Backtest validation and calibration review",
        statement: `Validation records ${calibrationReview?.proposedAdjustments.length ?? 0} AI-proposed calibration adjustments and ${businessFollowUps.length} persisted business follow-ups. Every adjustment requires human approval.`,
        source: "Backtest Lab review state",
        href: "/backtest",
      }),
    ],
    "/brief": [...resultFacts, governance[0] ? [governance[0]] : []].flat(),
    "/setup": [
      fact({
        id: "status.ai-provider",
        kind: "status",
        label: "AI provider",
        statement: `${aiMode === "openai" ? "The server-side OpenAI provider is configured" : "The deterministic demo provider is active"}. Credentials are never sent to the browser.`,
        source: "Runtime status",
        href: "/setup",
      }),
      fact({
        id: "status.audit-store",
        kind: "status",
        label: "Audit store",
        statement: `The local audit store reports ${persistenceStatus} status.`,
        source: "Runtime status",
        href: "/setup",
      }),
    ],
  };

  return [...shared, ...routeFacts[page]].filter((item, index, all) => all.findIndex((candidate) => candidate.id === item.id) === index).slice(0, 32);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

export function parseCopilotPayload(payload: unknown): ScenarioCopilotResponse {
  const envelope = isRecord(payload) ? payload : null;
  const value = envelope && isRecord(envelope.data) ? envelope.data : envelope;
  if (!value
    || typeof value.intent !== "string" || !intents.has(value.intent)
    || typeof value.headlineCode !== "string" || !(value.headlineCode in headlineCopy)
    || typeof value.answerCode !== "string" || !(value.answerCode in answerCopy)
    || !isStringArray(value.selectedFactIds)
    || !isStringArray(value.citationFactIds)
    || !isStringArray(value.nextActions) || !value.nextActions.every((action) => action in nextActionCopy)
    || typeof value.needsClarification !== "boolean"
    || value.humanReviewRequired !== true
    || value.limitation !== "synthetic-demonstration") {
    throw new Error("Scenario Copilot returned an invalid response. Your conversation is still available to retry.");
  }
  const response = value as unknown as ScenarioCopilotResponse;
  const selected = new Set(response.selectedFactIds);
  const citations = new Set(response.citationFactIds);
  const actions = new Set(response.nextActions);
  const genericSummary = response.headlineCode === "page-context" && response.answerCode === "context-summary";
  const expected = response.intent === "out-of-scope" ? null : responseCodes[response.intent];
  const invalid = selected.size !== response.selectedFactIds.length
    || citations.size !== response.citationFactIds.length
    || actions.size !== response.nextActions.length
    || response.citationFactIds.some((id) => !selected.has(id))
    || response.nextActions.some((action) => !actionsByIntent[response.intent].includes(action))
    || response.needsClarification !== (response.answerCode === "clarification-needed")
    || (response.answerCode === "clarification-needed"
      && (response.headlineCode !== "more-context-needed" || selected.size > 0 || citations.size > 0))
    || (response.intent === "out-of-scope"
      && (response.answerCode !== "out-of-scope" || response.headlineCode !== "outside-prototype-scope" || selected.size > 0 || citations.size > 0 || actions.size > 0))
    || (response.intent !== "out-of-scope" && response.answerCode !== "clarification-needed" && !genericSummary
      && (response.headlineCode !== expected?.[0] || response.answerCode !== expected?.[1]));
  if (invalid) {
    throw new Error("Scenario Copilot returned an invalid response. Your conversation is still available to retry.");
  }
  return response;
}

function responseFacts(response: ScenarioCopilotResponse, facts: ScenarioCopilotFact[]) {
  const selected = new Set(response.selectedFactIds);
  return facts.filter((item) => selected.has(item.id));
}

function FactCard({ item, cited }: { item: ScenarioCopilotFact; cited: boolean }) {
  return (
    <article className={styles.factCard}>
      <div className={styles.factTopline}>
        <span>{item.kind}</span>
        {cited && <span className={styles.cited}>cited</span>}
      </div>
      <strong>{item.label}</strong>
      <p>{item.statement}</p>
      {item.href
        ? <Link href={item.href} className={styles.sourceLink}>{item.source}<ExternalLink aria-hidden="true" /></Link>
        : <span className={styles.sourceText}>{item.source}</span>}
    </article>
  );
}

export interface ScenarioCopilotProps {
  className?: string;
  defaultOpen?: boolean;
}

export function ScenarioCopilot({ className, defaultOpen = false }: ScenarioCopilotProps) {
  const pathname = usePathname();
  const studio = useStudio();
  const page = normalizePage(pathname);
  const facts = useMemo(() => buildFacts(page, studio), [page, studio]);
  const contextReady = studio.persistenceStatus === "ready" || studio.persistenceStatus === "saved";
  const contextUnavailable = studio.persistenceStatus === "error";
  const [open, setOpen] = useState(defaultOpen);
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const retryRef = useRef<PendingRequest | null>(null);
  const restoreLauncherFocusRef = useRef(false);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const openWithPrompt = (event: Event) => {
      const prompt = (event as CustomEvent<{ prompt?: string }>).detail?.prompt;
      setOpen(true);
      if (prompt) setDraft(clean(prompt, 1_200));
      requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    };
    window.addEventListener("treasury:open-copilot", openWithPrompt);
    return () => window.removeEventListener("treasury:open-copilot", openWithPrompt);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        restoreLauncherFocusRef.current = true;
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  useEffect(() => {
    if (!open && restoreLauncherFocusRef.current) {
      launcherRef.current?.focus({ preventScroll: true });
      restoreLauncherFocusRef.current = false;
    }
  }, [open]);

  useEffect(() => {
    const thread = threadRef.current;
    if (!thread) return;
    const latestMessage = messages.at(-1);
    if (latestMessage?.role === "assistant") {
      const assistantMessages = thread.querySelectorAll<HTMLElement>("[data-copilot-assistant]");
      const latestAssistant = assistantMessages.item(assistantMessages.length - 1);
      thread.scrollTo({ top: Math.max(0, latestAssistant.offsetTop - 8), behavior: "smooth" });
      return;
    }
    thread.scrollTo({ top: thread.scrollHeight, behavior: "smooth" });
  }, [busy, messages, open]);

  async function execute(request: PendingRequest) {
    setBusy(true);
    setError(null);
    retryRef.current = request;
    try {
      const response = await fetch("/api/ai/copilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const record = isRecord(payload) ? payload : null;
        const nestedError = record && isRecord(record.error) ? record.error : null;
        throw new Error(
          (record && typeof record.message === "string" && record.message)
          || (nestedError && typeof nestedError.message === "string" && nestedError.message)
          || "Scenario Copilot is temporarily unavailable.",
        );
      }
      const result = parseCopilotPayload(payload);
      const content = answerCopy[result.answerCode];
      const selected = responseFacts(result, request.facts);
      setMessages((current) => [...current, {
        id: crypto.randomUUID(),
        role: "assistant",
        content,
        historyContent: clean([content, ...selected.map((item) => `${item.label}: ${item.statement}`)].join(" "), 600),
        response: result,
        facts: request.facts,
      }]);
      retryRef.current = null;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Scenario Copilot is temporarily unavailable.");
    } finally {
      setBusy(false);
    }
  }

  function ask(rawMessage: string) {
    const message = clean(rawMessage, 1_200);
    if (!message || busy || !contextReady) return;
    const history = messages.slice(-6).map(({ role, content, historyContent }) => ({ role, content: clean(historyContent ?? content, 600) }));
    setMessages((current) => [...current, { id: crypto.randomUUID(), role: "user", content: message }]);
    setDraft("");
    void execute({ message, page, history, facts });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    ask(draft);
  }

  function onComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      ask(draft);
    }
  }

  function close() {
    restoreLauncherFocusRef.current = true;
    setOpen(false);
  }

  function clearConversation() {
    setMessages([]);
    setError(null);
    retryRef.current = null;
    requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  }

  function retry() {
    const request = retryRef.current;
    if (request) void execute(request);
  }

  return (
    <div className={`${styles.root}${className ? ` ${className}` : ""}`}>
      {!open && (
        <button
          ref={launcherRef}
          type="button"
          className={styles.launcher}
          aria-expanded="false"
          aria-controls="scenario-copilot-panel"
          onClick={() => setOpen(true)}
          data-testid="scenario-copilot-launcher"
        >
          <span className={styles.launcherIcon}><Bot aria-hidden="true" /></span>
          <span className={styles.launcherCopy}><strong>Scenario Copilot</strong><small>{contextReady ? "Verified answers" : "Loading context"}</small></span>
          <span className={contextReady ? styles.liveDot : styles.pendingDot} aria-hidden="true" />
        </button>
      )}

      {open && typeof document !== "undefined" && createPortal(
        <aside
          id="scenario-copilot-panel"
          className={styles.drawer}
          role="dialog"
          aria-modal="false"
          aria-labelledby="scenario-copilot-title"
          data-testid="scenario-copilot-panel"
        >
          <header className={styles.header}>
            <div className={styles.identity}>
              <span className={styles.botMark}><Bot aria-hidden="true" /></span>
              <div>
                <span className={styles.kicker}>Governed interpretation</span>
                <h2 id="scenario-copilot-title">Scenario Copilot</h2>
              </div>
            </div>
            <div className={styles.headerActions}>
              <button type="button" className={styles.headerButton} onClick={clearConversation} aria-label="Start a new copilot conversation" title="New conversation"><RotateCcw aria-hidden="true" /></button>
              <button type="button" className={styles.headerButton} onClick={close} aria-label="Close Scenario Copilot"><X aria-hidden="true" /></button>
            </div>
          </header>

          <div className={styles.contextBar}>
            <span><MessageSquareText aria-hidden="true" />Context: <strong>{pageLabels[page]}</strong></span>
            <span className={`${styles.provider} ${studio.aiMode === "openai" ? styles.providerConfigured : ""}`}><i aria-hidden="true" />{studio.aiMode === "openai" ? "OpenAI selected" : "Deterministic demo"}</span>
          </div>

          <div ref={threadRef} className={styles.thread} role="log" aria-live="polite" aria-relevant="additions text">
            {messages.length === 0 && (
              <section className={styles.welcome}>
                <div className={styles.welcomeIcon}><Database aria-hidden="true" /></div>
                <h3>Ask about the governed story</h3>
                <p>I can explain assumptions, scenario paths, deterministic results, methodology, and traceability already present on this screen.</p>
                <div className={styles.promptList} aria-label={`Suggested questions for ${pageLabels[page]}`}>
                  {quickPrompts[page].map((prompt) => (
                    <button key={prompt} type="button" onClick={() => ask(prompt)} disabled={busy || !contextReady}>
                      <span>{prompt}</span><ArrowRight aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </section>
            )}

            {messages.map((message) => {
              const selected = message.response && message.facts ? responseFacts(message.response, message.facts) : [];
              const citations = new Set(message.response?.citationFactIds ?? []);
              return message.role === "user" ? (
                <div className={styles.userRow} key={message.id}>
                  <div className={styles.userMessage}>{message.content}</div>
                </div>
              ) : (
                <article className={styles.assistantMessage} key={message.id} data-copilot-assistant>
                  <div className={styles.assistantHeading}>
                    <span className={styles.miniBot}><Bot aria-hidden="true" /></span>
                    <div>
                      <span>Scenario Copilot</span>
                      <strong>{message.response ? headlineCopy[message.response.headlineCode] : "Response"}</strong>
                    </div>
                  </div>
                  <p className={styles.answer}>{message.content}</p>
                  {selected.length > 0 && (
                    <div className={styles.factList}>
                      {selected.map((item) => <FactCard key={item.id} item={item} cited={citations.has(item.id)} />)}
                    </div>
                  )}
                  {message.response && message.response.nextActions.length > 0 && (
                    <div className={styles.actions}>
                      {message.response.nextActions.map((action) => {
                        const next = nextActionCopy[action];
                        return <Link key={action} href={next.href} onClick={() => setOpen(false)}>{next.label}<ArrowRight aria-hidden="true" /></Link>;
                      })}
                    </div>
                  )}
                  <div className={styles.reviewNote}><ShieldCheck aria-hidden="true" />Human review required before decisions.</div>
                </article>
              );
            })}

            {busy && (
              <div className={styles.thinking} role="status"><LoaderCircle aria-hidden="true" />Reading governed context and selecting exact facts…</div>
            )}

            {!contextReady && !busy && (
              <div className={contextUnavailable ? styles.error : styles.thinking} role="status"><LoaderCircle aria-hidden="true" />{contextUnavailable ? "Governed context is unavailable. Refresh the page before using Copilot." : "Loading the governed state before answers are enabled…"}</div>
            )}

            {error && (
              <div className={styles.error} role="alert">
                <div><strong>Copilot could not answer.</strong><p>{error}</p></div>
                <button type="button" onClick={retry} disabled={busy}><RefreshCw aria-hidden="true" />Retry</button>
              </div>
            )}
          </div>

          <div className={styles.composerRegion}>
            {messages.length > 0 && (
              <div className={styles.contextPrompts}>
                {quickPrompts[page].slice(0, 2).map((prompt) => <button key={prompt} type="button" onClick={() => ask(prompt)} disabled={busy || !contextReady}>{prompt}</button>)}
              </div>
            )}
            <form className={styles.composer} onSubmit={submit}>
              <label htmlFor="scenario-copilot-input">Ask Scenario Copilot</label>
              <div className={styles.composerBox}>
                <textarea
                  ref={inputRef}
                  id="scenario-copilot-input"
                  value={draft}
                  rows={2}
                  maxLength={1_200}
                  placeholder={contextReady ? `Ask about ${pageLabels[page].toLowerCase()}…` : contextUnavailable ? "Governed context unavailable" : "Loading governed context…"}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={onComposerKeyDown}
                  disabled={busy || !contextReady}
                />
                <button type="submit" disabled={busy || !contextReady || !draft.trim()} aria-label="Send question"><SendHorizontal aria-hidden="true" /></button>
              </div>
              <span className={styles.composerHint}>Enter to send · Shift+Enter for a new line</span>
            </form>
            <div className={styles.boundary}>
              <ShieldCheck aria-hidden="true" />
              <span><strong>Interpretation only.</strong> Deterministic engine owns calculations · Human review required · Synthetic data</span>
            </div>
          </div>
        </aside>,
        document.body,
      )}
    </div>
  );
}
