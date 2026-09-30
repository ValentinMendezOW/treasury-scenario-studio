"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { ScenarioRunOutput, SourceType } from "@/lib/domain";
import type { CalibrationReview, ProductInterviewExtraction, ScenarioInterpretation } from "@/lib/ai/contracts";
import { assumptions as seededAssumptions, products, riskFactors, scenarios, type ReviewStatus, type StudioScenario } from "@/lib/seeds";
import {
  buildFactorPaths, calculateStudioRun, scenarioVariantFromName, scenarioVariantMultiplier,
  severeComparisonFromRun, type ScenarioVariant,
} from "@/lib/studio-model";
import { factorPathProvenance, type FactorPathEditMetadata } from "@/lib/scenario-provenance";
import {
  inferInterviewStep,
  INTERVIEW_QUESTIONS,
  interviewAssistantReply,
} from "@/lib/interview-turn";

export interface MutableAssumption {
  id: string;
  productId: string;
  driver: string;
  field: string;
  value: number;
  textValue?: string;
  unit: string;
  confidence: number;
  status: ReviewStatus;
  owner: string;
  source: string;
  sourceType: SourceType;
  evidence: string;
  version: number;
  material: boolean;
  updatedAt: string;
  reviewComment?: string;
}

export interface ChatMessage {
  id: string;
  role: "assistant" | "user";
  content: string;
  evidenceRef?: string;
}

export interface EvidenceDocumentRecord {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  processingStatus: string;
  uploadedAt: string;
}

export interface BusinessFollowUpRecord {
  id: string;
  productId: string;
  question: string;
  owner: string;
  status: string;
  createdAt: string;
}

export interface SavedScenarioDraft {
  id: string;
  name: string;
  narrative: string;
  horizonMonths: number;
  status: string;
  createdAt: string;
  version: number;
  factorPaths: Array<{
    riskFactorId: string;
    month: number;
    value: number;
    unit: string;
    sourceSentence: string;
    confidence: number;
    userConfirmed: boolean;
  }>;
}

export interface AuditRecord {
  id: string;
  title: string;
  detail: string;
  time: string;
  kind: "approval" | "edit" | "run" | "follow-up";
}

interface InterviewSavePayload {
  interviewId: string;
  productId: string;
  title: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  completed: boolean;
  actor: string;
}

interface StudioContextValue {
  aiMode: "mock" | "openai";
  aiBusy: "interview" | "scenario" | "calibration" | null;
  aiError: string | null;
  interviewAnalysis: ProductInterviewExtraction | null;
  reviewInterviewProposal: (index: number, status: "approved" | "draft" | "rejected" | "unknown") => void;
  scenarioInterpretation: ScenarioInterpretation | null;
  calibrationReview: CalibrationReview | null;
  requestCalibrationReview: (deterministicMetrics: unknown, currentAssumptions: unknown, historicalContext?: string) => void;
  persistenceStatus: "ready" | "saving" | "saved" | "error";
  selectedProductId: string;
  setSelectedProductId: (id: string) => void;
  assumptions: MutableAssumption[];
  assumptionHistory: MutableAssumption[];
  updateAssumption: (id: string, updates: Partial<Pick<MutableAssumption, "value" | "status" | "reviewComment">>) => Promise<boolean>;
  activeInterviewId: string;
  interviewMessages: ChatMessage[];
  evidenceDocuments: EvidenceDocumentRecord[];
  attachInterviewDocument: (document: EvidenceDocumentRecord & { text: string }) => void;
  interviewStep: number;
  interviewComplete: boolean;
  answerInterview: (content: string) => void;
  retryInterviewSave: () => void;
  interviewSavePending: boolean;
  resetInterview: () => void;
  scenarioId: string;
  setScenarioId: (id: string) => void;
  scenarioNarrative: string;
  setScenarioNarrative: (value: string) => void;
  scenarioInterpreted: boolean;
  interpretScenario: () => void;
  saveScenarioDraft: () => Promise<void>;
  savedScenarioDrafts: SavedScenarioDraft[];
  activeScenarioDraftId: string | null;
  loadScenarioDraft: (id: string) => void;
  ambiguitiesAccepted: boolean;
  acceptAmbiguities: () => void;
  calculationAssumptionIssues: MutableAssumption[];
  calculationAssumptionsConfirmed: boolean;
  confirmCalculationAssumptions: () => void;
  variant: ScenarioVariant;
  setVariant: (value: ScenarioVariant) => void;
  factorOverrides: Record<string, number[]>;
  factorPathEdits: Record<string, FactorPathEditMetadata>;
  setFactorPath: (factorId: string, values: number[]) => void;
  horizon: number;
  setHorizon: (months: number) => void;
  currentRun: ScenarioRunOutput;
  previousRun: ScenarioRunOutput | null;
  comparisonRun: ScenarioRunOutput;
  runCurrentScenario: () => Promise<ScenarioRunOutput>;
  betaOverrides: Record<string, number>;
  setBetaOverride: (productId: string, value: number) => Promise<void>;
  audit: AuditRecord[];
  businessFollowUps: BusinessFollowUpRecord[];
  followUpCreated: boolean;
  createFollowUp: () => Promise<boolean>;
  calibrationDeclined: boolean;
  declineCalibration: () => void;
  toast: string | null;
  notify: (message: string) => void;
}

const interviewAssumptionLabels: Record<string, string> = {
  betaMid: "Middle beta",
  lagMonths: "Repricing lag",
  rateFloor: "Rate floor",
  volumeElasticity: "Volume elasticity",
  referenceRateId: "Reference rate",
  priceSetter: "Price setter",
};
const calculationAssumptionFields = new Set(["Middle beta", "Repricing lag", "Rate floor", "Volume elasticity"]);

export function displayAssumptionField(field: string) {
  return interviewAssumptionLabels[field] ?? field;
}

export function isEngineActiveAssumptionField(field: string) {
  return calculationAssumptionFields.has(displayAssumptionField(field));
}

function seededSourceType(source: string): SourceType {
  const normalized = source.toLowerCase();
  if (normalized.includes("interview")) return "interview";
  if (normalized.includes("backtest") || normalized.includes("history")) return "historical";
  if (normalized.includes("contract")) return "document";
  return "synthetic";
}

const startingMessages = (interviewId: string): ChatMessage[] => [
  {
    id: "msg-1",
    role: "assistant",
    content: "I’ll capture the pricing and balance behavior for Retail interest-bearing savings. I’ll ask one focused question at a time and cite each answer in the proposed assumptions.",
  },
  { id: "msg-2", role: "assistant", content: INTERVIEW_QUESTIONS[0].text, evidenceRef: `${interviewId} · Active question` },
];

const initialAudit: AuditRecord[] = [
  { id: "audit-1", title: "Snapshot AS-3.2 created", detail: "24 material assumptions across six products", time: "09:12", kind: "approval" },
  { id: "audit-2", title: "Rapid easing · Central completed", detail: "Engine v1.0.0 · 72 product-month results", time: "09:16", kind: "run" },
  { id: "audit-3", title: "Savings lag approved", detail: "Evidence: INT-002 turn 9", time: "09:18", kind: "approval" },
];

const StudioContext = createContext<StudioContextValue | null>(null);

type AIResponse<T> = {
  ok?: boolean;
  data?: T;
  provider?: string;
  message?: string;
  error?: { message?: string };
};

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json() as AIResponse<T>;
  if (!response.ok || !payload.data) throw new Error(payload.message ?? payload.error?.message ?? "The request could not be completed.");
  return payload.data;
}

const aiToEngineFactor: Record<string, string> = {
  policy_rate: "policy-rate",
  short_market_rate: "sofr",
  competitor_deposit_rate: "competitor-rate",
  mortgage_prepayment_multiplier: "prepayment-index",
};
const scenarioActor = "demo-operator";
const historicalPopulationQuestion = "Confirm the historical product population and pricing decision used for the starting-rate vintage.";

function pathSeedForScenario(input: {
  scenarioId: string;
  narrative: string;
  horizon: number;
  factorOverrides: Record<string, number[]>;
  interpretation: ScenarioInterpretation | null;
  currentRun: ScenarioRunOutput;
}): StudioScenario {
  const seeded = scenarios.find((item) => item.id === input.scenarioId) ?? scenarios[0];
  if (input.scenarioId !== "custom") return seeded;
  const sourceSentences = Object.fromEntries(Object.keys(input.factorOverrides).map((factorId) => {
    const interpreted = input.interpretation?.factorPaths.find((path) => (aiToEngineFactor[path.riskFactorId] ?? path.riskFactorId.replaceAll("_", "-")) === factorId);
    const restored = input.currentRun.scenario.narrative === input.narrative
      ? input.currentRun.confirmedFactorPaths.find((path) => path.riskFactorId === factorId)
      : undefined;
    return [factorId, interpreted?.sourceSentence ?? restored?.sourceSentence ?? `No movement inferred for ${factorId}; held at its base value.`];
  }));
  const restoredName = input.currentRun.scenario.name.replace(/\s*·\s*(?:Mild|Central|Severe)(?:\s+(?:draft|comparison))?\s*$/i, "");
  return {
    id: "custom",
    name: input.interpretation?.scenarioTitle ?? (restoredName || "Custom scenario"),
    narrative: input.narrative,
    summary: input.interpretation?.conciseSummary ?? "User-defined reviewed factor paths.",
    horizonMonths: input.horizon,
    confidence: input.interpretation?.overallConfidence ?? 0.7,
    paths: input.factorOverrides,
    sourceSentences,
    ambiguities: input.interpretation?.ambiguities.filter((item) => item.material).map((item) => item.description) ?? [],
  };
}

export function StudioProvider({ children }: { children: React.ReactNode }) {
  const [aiMode, setAIMode] = useState<"mock" | "openai">("mock");
  const [aiBusy, setAIBusy] = useState<"interview" | "scenario" | "calibration" | null>(null);
  const interviewRequestInFlight = useRef(false);
  const [aiError, setAIError] = useState<string | null>(null);
  const [interviewAnalysis, setInterviewAnalysis] = useState<ProductInterviewExtraction | null>(null);
  const [scenarioInterpretation, setScenarioInterpretation] = useState<ScenarioInterpretation | null>(null);
  const [calibrationReview, setCalibrationReview] = useState<CalibrationReview | null>(null);
  const [persistenceStatus, setPersistenceStatus] = useState<"ready" | "saving" | "saved" | "error">("saving");
  const [selectedProductId, setSelectedProductId] = useState("retail-savings");
  const [assumptionState, setAssumptionState] = useState<MutableAssumption[]>(() => seededAssumptions.map<MutableAssumption>((item) => ({
    ...item,
    sourceType: seededSourceType(item.source),
    status: item.status as ReviewStatus,
  })));
  const [assumptionHistory, setAssumptionHistory] = useState<MutableAssumption[]>([]);
  const [activeInterviewId, setActiveInterviewId] = useState("INT-002");
  const [interviewMessages, setInterviewMessages] = useState(() => startingMessages("INT-002"));
  const [pendingInterviewSave, setPendingInterviewSave] = useState<InterviewSavePayload | null>(null);
  const [interviewDocuments, setInterviewDocuments] = useState<Array<{ id: string; text: string }>>([]);
  const [evidenceDocuments, setEvidenceDocuments] = useState<EvidenceDocumentRecord[]>([]);
  const [interviewStep, setInterviewStep] = useState(0);
  const [scenarioId, setScenarioIdState] = useState("rapid-easing");
  const [scenarioNarrative, setScenarioNarrativeState] = useState(scenarios[0].narrative);
  const [scenarioInterpreted, setScenarioInterpreted] = useState(true);
  const [ambiguitiesAccepted, setAmbiguitiesAccepted] = useState(true);
  const [variant, setVariantState] = useState<ScenarioVariant>("central");
  const [factorOverrides, setFactorOverrides] = useState<Record<string, number[]>>({});
  const [factorPathEdits, setFactorPathEdits] = useState<Record<string, FactorPathEditMetadata>>({});
  const [savedScenarioDrafts, setSavedScenarioDrafts] = useState<SavedScenarioDraft[]>([]);
  const [activeScenarioDraftId, setActiveScenarioDraftId] = useState<string | null>(null);
  const [horizon, setHorizonState] = useState(12);
  const [calculationDraftsConfirmed, setCalculationDraftsConfirmed] = useState(false);
  const [currentRun, setCurrentRun] = useState<ScenarioRunOutput>(() => calculateStudioRun("rapid-easing", "central", {}, 1));
  const [previousRun, setPreviousRun] = useState<ScenarioRunOutput | null>(null);
  const [audit, setAudit] = useState(initialAudit);
  const [businessFollowUps, setBusinessFollowUps] = useState<BusinessFollowUpRecord[]>([]);
  const [followUpCreated, setFollowUpCreated] = useState(false);
  const [calibrationDeclined, setCalibrationDeclined] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/ai/status", { cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((value: { mode?: "mock" | "openai" } | null) => { if (active && value?.mode) setAIMode(value.mode); })
      .catch(() => { /* Mock mode remains a safe local fallback. */ });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/state", { cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error("State endpoint unavailable");
        return response.json() as Promise<{
          assumptions?: Array<{
            id: string; productId: string; assumptionType: string; numericValue: number | null; textValue: string | null;
            unit: string | null; confidence: number; status: string; sourceType: SourceType; sourceReference: string; sourceExcerpt: string;
            version: number; effectiveDate: string; reviewComment?: string | null;
          }>;
          scenarios?: SavedScenarioDraft[];
          latestRun?: ScenarioRunOutput | null;
          auditEvents?: Array<{ id: string; entityType: string; entityId: string; action: string; timestamp: string; reason?: string | null }>;
          interviews?: Array<{ id: string; productId: string; status: "in_progress" | "completed"; startedAt: string; completedAt: string | null }>;
          interviewMessages?: Array<{ id: string; interviewId: string; role: "assistant" | "user" | "system"; content: string; createdAt: string }>;
          documents?: EvidenceDocumentRecord[];
          businessFollowUps?: BusinessFollowUpRecord[];
        }>;
      })
      .then((state) => {
        if (!active) return;
        const persistedFollowUps = state.businessFollowUps ?? [];
        setBusinessFollowUps(persistedFollowUps);
        setFollowUpCreated(persistedFollowUps.some((item) =>
          item.productId === "retail-savings" && item.question === historicalPopulationQuestion));
        setEvidenceDocuments(state.documents ?? []);
        setSavedScenarioDrafts((state.scenarios ?? [])
          .filter((scenario) => scenario.status === "draft")
          .sort((left, right) => right.createdAt.localeCompare(left.createdAt)));
        const currentRows = (state.assumptions ?? [])
          .filter((item) => item.status !== "superseded")
          .sort((left, right) => right.version - left.version);
        const byField = new Map(currentRows.map((item) => [`${item.productId}|${item.assumptionType}`, item]));
        const seedKeys = new Set(seededAssumptions.map((item) => `${item.productId}|${item.field}`));
        const merged = seededAssumptions.map<MutableAssumption>((seed) => {
          const persisted = byField.get(`${seed.productId}|${seed.field}`);
          if (!persisted) return { ...seed, sourceType: seededSourceType(seed.source), status: seed.status as ReviewStatus };
          return {
            ...seed,
            value: persisted.numericValue ?? seed.value,
            textValue: persisted.textValue ?? undefined,
            unit: persisted.unit ?? seed.unit,
            confidence: persisted.confidence,
            status: persisted.status as ReviewStatus,
            source: persisted.sourceReference,
            sourceType: persisted.sourceType,
            evidence: persisted.sourceExcerpt,
            version: persisted.version,
            updatedAt: persisted.effectiveDate,
            reviewComment: persisted.reviewComment ?? undefined,
          };
        });
        const additional = currentRows.filter((item) => !seedKeys.has(`${item.productId}|${item.assumptionType}`)).map<MutableAssumption>((item) => ({
          id: item.id,
          productId: item.productId,
          driver: "Product configuration",
          field: item.assumptionType,
          value: item.numericValue ?? 0,
          textValue: item.textValue ?? undefined,
          unit: item.unit ?? "",
          confidence: item.confidence,
          status: item.status as ReviewStatus,
          owner: products.find((product) => product.id === item.productId)?.owner ?? "Treasury review",
          source: item.sourceReference,
          sourceType: item.sourceType,
          evidence: item.sourceExcerpt,
          version: item.version,
          material: isEngineActiveAssumptionField(item.assumptionType),
          updatedAt: item.effectiveDate,
          reviewComment: item.reviewComment ?? undefined,
        }));
        setAssumptionState([...merged, ...additional]);
        setAssumptionHistory((state.assumptions ?? [])
          .filter((item) => item.status === "superseded")
          .sort((left, right) => right.version - left.version)
          .map<MutableAssumption>((item) => {
            const seed = seededAssumptions.find((candidate) => candidate.productId === item.productId && candidate.field === item.assumptionType);
            return {
              id: item.id,
              productId: item.productId,
              driver: seed?.driver ?? "Product configuration",
              field: item.assumptionType,
              value: item.numericValue ?? seed?.value ?? 0,
              textValue: item.textValue ?? undefined,
              unit: item.unit ?? seed?.unit ?? "",
              confidence: item.confidence,
              status: "superseded" as ReviewStatus,
              owner: seed?.owner ?? products.find((product) => product.id === item.productId)?.owner ?? "Treasury review",
              source: item.sourceReference,
              sourceType: item.sourceType,
              evidence: item.sourceExcerpt,
              version: item.version,
              material: seed?.material ?? isEngineActiveAssumptionField(item.assumptionType),
              updatedAt: item.effectiveDate,
              reviewComment: item.reviewComment ?? undefined,
            };
          }));
        if (state.latestRun?.run.status === "completed") {
          const restoredRun = state.latestRun;
          const restoredVariant = scenarioVariantFromName(restoredRun.scenario.name);
          const selectedScale = scenarioVariantMultiplier(restoredVariant);
          const baseByFactor = new Map(restoredRun.snapshot.riskFactors.map((factor) => [factor.id, factor.baseValue]));
          const groupedPaths = new Map<string, Array<{ month: number; value: number }>>();
          for (const path of restoredRun.confirmedFactorPaths) {
            const points = groupedPaths.get(path.riskFactorId) ?? [];
            const base = baseByFactor.get(path.riskFactorId) ?? path.value;
            points.push({ month: path.month, value: base + (path.value - base) / selectedScale });
            groupedPaths.set(path.riskFactorId, points);
          }
          const restoredOverrides = Object.fromEntries([...groupedPaths].map(([factorId, points]) => [
            factorId,
            points.sort((left, right) => left.month - right.month).map((point) => point.value),
          ]));
          const restoredInterpretationPaths = [...groupedPaths].map(([factorId, points]) => {
            const stored = restoredRun.confirmedFactorPaths.find((path) => path.riskFactorId === factorId)!;
            return {
              riskFactorId: factorId,
              unit: stored.unit,
              baseValue: baseByFactor.get(factorId) ?? points[0]?.value ?? 0,
              monthlyValues: restoredOverrides[factorId] ?? [],
              sourceSentence: stored.sourceSentence,
              interpretationRationale: `Restored from the confirmed path persisted with ${restoredRun.run.id}.`,
              confidence: stored.confidence,
              requiresConfirmation: false,
            };
          });
          const restoredSeed = scenarios.find((candidate) => candidate.narrative.trim() === restoredRun.scenario.narrative.trim());
          setCurrentRun(restoredRun);
          setScenarioIdState(restoredSeed?.id ?? "custom");
          setScenarioNarrativeState(restoredRun.scenario.narrative);
          setScenarioInterpreted(true);
          setAmbiguitiesAccepted(true);
          setVariantState(restoredVariant);
          setHorizonState(restoredRun.scenario.horizonMonths);
          setFactorOverrides(restoredOverrides);
          // Stored source sentences already carry their historical provenance;
          // loading them must not manufacture a new edit in this browser session.
          setFactorPathEdits({});
          setScenarioInterpretation({
            scenarioTitle: restoredRun.scenario.name.replace(/\s*·\s*(?:Mild|Central|Severe)(?:\s+(?:draft|comparison))?\s*$/i, ""),
            conciseSummary: `Confirmed interpretation restored from ${restoredRun.run.id}; source sentences and confidence are retained from its immutable factor paths.`,
            horizonMonths: restoredRun.scenario.horizonMonths,
            factorPaths: restoredInterpretationPaths,
            ambiguities: [],
            clarificationQuestions: [],
            variants: [],
            excludedNarrativeItems: [],
            overallConfidence: restoredInterpretationPaths.reduce((sum, path) => sum + path.confidence, 0) / Math.max(restoredInterpretationPaths.length, 1),
          });
        }
        if (state.auditEvents?.length) {
          setAudit(state.auditEvents.slice(0, 20).map((event) => ({
            id: event.id,
            title: `${event.entityType.replaceAll("_", " ")} · ${event.action}`,
            detail: event.reason ?? event.entityId,
            time: event.timestamp.slice(11, 16),
            kind: event.action === "approved" ? "approval" : event.action === "completed" ? "run" : event.entityType === "business_follow_up" ? "follow-up" : "edit",
          })));
        }
        const latestInterview = (state.interviews ?? [])
          .filter((interview) => interview.productId === "retail-savings")
          .sort((left, right) => right.startedAt.localeCompare(left.startedAt))[0];
        const restoredInterviewId = latestInterview?.id ?? "INT-002";
        setActiveInterviewId(restoredInterviewId);
        const restored = (state.interviewMessages ?? [])
          .filter((message) => message.interviewId === restoredInterviewId && message.role !== "system")
          .map<ChatMessage>((message) => ({ id: message.id, role: message.role as "assistant" | "user", content: message.content, evidenceRef: `${restoredInterviewId} · ${message.createdAt}` }));
        if (restored.length) {
          const restoredStep = inferInterviewStep(restored);
          if (latestInterview?.status !== "completed" && restored.at(-1)?.role === "user") {
            restored.push({ id: `resume-question-${restoredStep}`, role: "assistant", content: INTERVIEW_QUESTIONS[restoredStep]!.text, evidenceRef: `${restoredInterviewId} · Resume` });
          }
          setInterviewMessages(restored);
          setInterviewStep(latestInterview?.status === "completed" ? INTERVIEW_QUESTIONS.length : restoredStep);
        } else {
          setInterviewMessages(startingMessages(restoredInterviewId));
          setInterviewStep(latestInterview?.status === "completed" ? INTERVIEW_QUESTIONS.length : 0);
        }
        setPersistenceStatus("ready");
      })
      .catch(() => { if (active) setPersistenceStatus("error"); });
    return () => { active = false; };
  }, []);

  const notify = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(null), 2800);
  }, []);

  const betaValues = useMemo(() => {
    const values: Record<string, number> = {};
    for (const assumption of assumptionState) {
      if (assumption.field === "Middle beta" && assumption.status !== "rejected" && assumption.status !== "unknown") values[assumption.productId] = assumption.value;
    }
    return values;
  }, [assumptionState]);
  const calculationAssumptionIssues = useMemo(() => assumptionState.filter((assumption) =>
    calculationAssumptionFields.has(assumption.field) && assumption.status !== "approved"), [assumptionState]);
  const calculationAssumptionBlockers = calculationAssumptionIssues.filter((assumption) => assumption.status === "unknown" || assumption.status === "rejected");
  const calculationAssumptionsConfirmed = calculationAssumptionBlockers.length === 0
    && (calculationAssumptionIssues.length === 0 || calculationDraftsConfirmed);

  const persistAssumption = useCallback(async (target: MutableAssumption, updates: Partial<Pick<MutableAssumption, "value" | "status" | "reviewComment">>) => {
    setPersistenceStatus("saving");
    try {
      const listResponse = await fetch("/api/assumptions", { cache: "no-store" });
      if (!listResponse.ok) throw new Error("Assumption register unavailable");
      const list = await listResponse.json() as { assumptions?: Array<{ id: string; productId: string; assumptionType: string; version: number; status: string }> };
      const current = (list.assumptions ?? [])
        .filter((item) => item.productId === target.productId && item.assumptionType === target.field && item.status !== "superseded")
        .sort((left, right) => right.version - left.version)[0];
      if (!current) throw new Error("Current assumption version unavailable");
      const body: Record<string, unknown> = {
        id: current.id,
        actor: "demo-operator",
        reason: updates.reviewComment ?? (updates.status ? `Human review set status to ${updates.status}` : "Parameter edited in guided workflow"),
        effectiveDate: "2026-09-26",
      };
      if (updates.value !== undefined) body.numericValue = updates.value;
      if (updates.status !== undefined && updates.status !== "follow-up") body.status = updates.status;
      if (updates.reviewComment !== undefined) body.reviewComment = updates.reviewComment;
      const response = await fetch("/api/assumptions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error("Assumption version could not be persisted");
      const payload = await response.json() as { assumption?: { version: number; status: string; numericValue: number | null } };
      if (!payload.assumption) throw new Error("Assumption version response was incomplete");
      setPersistenceStatus("saved");
      return payload.assumption;
    } catch (error) {
      setPersistenceStatus("error");
      throw error;
    }
  }, []);

  const updateAssumption = useCallback(async (id: string, updates: Partial<Pick<MutableAssumption, "value" | "status" | "reviewComment">>) => {
    const target = assumptionState.find((assumption) => assumption.id === id);
    if (!target) return false;
    try {
      const persisted = await persistAssumption(target, updates);
      const persistedStatus = persisted.status === "approved" || persisted.status === "rejected" || persisted.status === "unknown" || persisted.status === "draft"
        ? persisted.status
        : target.status;
      const next = {
        ...target,
        ...updates,
        value: persisted.numericValue ?? updates.value ?? target.value,
        status: persistedStatus,
        version: persisted.version,
        updatedAt: "2026-09-26",
      };
      setAssumptionHistory((history) => [{ ...target }, ...history]);
      setAssumptionState((current) => current.map((assumption) => assumption.id === id ? next : assumption));
      setCalculationDraftsConfirmed(false);
      const action = updates.status ? `Status set to ${updates.status}` : "Parameter edited";
      setAudit((records) => [{ id: `audit-${Date.now()}`, title: `${target.field} · ${action}`, detail: `${target.productId} · version ${persisted.version}`, time: "now", kind: updates.status === "approved" ? "approval" : "edit" }, ...records]);
      notify(`${target.field} updated. A new version was recorded.`);
      return true;
    } catch {
      notify(`${target.field} could not be persisted. The governed book was not changed; refresh before running.`);
      return false;
    }
  }, [assumptionState, notify, persistAssumption]);

  const persistInterviewExchange = useCallback(async (payload: InterviewSavePayload) => {
    setPersistenceStatus("saving");
    try {
      const response = await fetch("/api/interviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error("Interview persistence failed");
      setPendingInterviewSave(null);
      setPersistenceStatus("saved");
      return true;
    } catch {
      setPersistenceStatus("error");
      notify("The interview turn remains visible but was not saved. Retry the local save before continuing.");
      return false;
    }
  }, [notify]);

  const retryInterviewSave = useCallback(() => {
    if (pendingInterviewSave) void persistInterviewExchange(pendingInterviewSave);
  }, [pendingInterviewSave, persistInterviewExchange]);

  const answerInterview = useCallback((content: string) => {
    const answer = content.trim();
    const activeQuestion = INTERVIEW_QUESTIONS[interviewStep];
    if (!answer || !activeQuestion || interviewRequestInFlight.current) return;
    interviewRequestInFlight.current = true;
    const userTurn = interviewMessages.length + 1;
    const messageStamp = Date.now();
    const userMessageId = `msg-user-${messageStamp}`;
    setInterviewMessages((current) => [...current, {
      id: userMessageId,
      role: "user",
      content: answer,
      evidenceRef: `${activeInterviewId} · Turn ${userTurn} · awaiting classification`,
    }]);
    const transcript = [...interviewMessages, { role: "user" as const, content: answer }]
      .map((message, index) => `[${activeInterviewId} · Turn ${index + 1}] ${message.role.toUpperCase()}: ${message.content}`)
      .join("\n");
    const productName = products.find((product) => product.id === selectedProductId)?.shortName ?? "selected product";
    setAIBusy("interview");
    setAIError(null);
    void postJson<ProductInterviewExtraction>("/api/ai/interview", {
      transcript,
      activeQuestionId: activeQuestion.id,
      latestUserTurn: answer,
      productContext: `Synthetic product ${selectedProductId}. Extract proposals only; human approval is required.`,
      documents: interviewDocuments,
    }).then((analysis) => {
      const substantive = analysis.turnDisposition === "substantive-answer";
      const nextStep = substantive
        ? Math.min(interviewStep + 1, INTERVIEW_QUESTIONS.length)
        : interviewStep;
      const nextQuestion = INTERVIEW_QUESTIONS[nextStep];
      const nextAssistant = analysis.turnDisposition === "substantive-answer"
        ? nextQuestion?.text ?? "The governed question tree is complete. Review the extracted assumptions and evidence before approval."
        : interviewAssistantReply(analysis.turnDisposition, productName, activeQuestion);
      if (substantive) setInterviewAnalysis(analysis);
      setInterviewMessages((current) => [
        ...current.map((message) => message.id === userMessageId
          ? {
              ...message,
              evidenceRef: `${activeInterviewId} · Turn ${userTurn} · ${substantive ? "evidence candidate" : "conversation only — not evidence"}`,
            }
          : message),
        {
          id: `msg-ai-${messageStamp + 1}`,
          role: "assistant",
          content: nextAssistant,
          evidenceRef: substantive
            ? `${activeInterviewId} · ${nextQuestion ? "Active question" : "Extraction summary"}`
            : `${activeInterviewId} · Turn ${userTurn + 1} · no progression`,
        },
      ]);
      setInterviewStep(nextStep);
      const savePayload: InterviewSavePayload = {
        interviewId: activeInterviewId,
        productId: selectedProductId,
        title: "Retail savings pricing and balance behavior",
        messages: [{ role: "user", content: answer }, { role: "assistant", content: nextAssistant }],
        completed: nextStep >= INTERVIEW_QUESTIONS.length,
        actor: "demo-operator",
      };
      setPendingInterviewSave(savePayload);
      void persistInterviewExchange(savePayload);
    }).catch((error: unknown) => {
      const recoveryMessage = `I could not validate that response, so I did not treat it as evidence or move the interview forward. Please try again. The current question is: ${activeQuestion.text}`;
      setInterviewMessages((current) => [
        ...current.map((message) => message.id === userMessageId
          ? { ...message, evidenceRef: `${activeInterviewId} · Turn ${userTurn} · not classified` }
          : message),
        {
          id: `msg-ai-${messageStamp + 1}`,
          role: "assistant",
          content: recoveryMessage,
          evidenceRef: `${activeInterviewId} · Turn ${userTurn + 1} · no progression`,
        },
      ]);
      const savePayload: InterviewSavePayload = {
        interviewId: activeInterviewId,
        productId: selectedProductId,
        title: "Retail savings pricing and balance behavior",
        messages: [{ role: "user", content: answer }, { role: "assistant", content: recoveryMessage }],
        completed: false,
        actor: "demo-operator",
      };
      setPendingInterviewSave(savePayload);
      void persistInterviewExchange(savePayload);
      setAIError(error instanceof Error ? error.message : "Interview analysis is temporarily unavailable; your answer is preserved.");
    }).finally(() => {
      interviewRequestInFlight.current = false;
      setAIBusy((current) => current === "interview" ? null : current);
    });
  }, [activeInterviewId, interviewDocuments, interviewMessages, interviewStep, persistInterviewExchange, selectedProductId]);

  const attachInterviewDocument = useCallback((document: EvidenceDocumentRecord & { text: string }) => {
    const { text, ...record } = document;
    setInterviewDocuments((current) => [
      ...current.filter((item) => item.id !== document.id),
      { id: document.id, text },
    ]);
    setEvidenceDocuments((current) => [
      record,
      ...current.filter((item) => item.id !== document.id),
    ]);
  }, []);

  const reviewInterviewProposal = useCallback((index: number, status: "approved" | "draft" | "rejected" | "unknown") => {
    const proposal = interviewAnalysis?.identifiedAssumptions[index];
    if (!proposal) return;
    const field = displayAssumptionField(proposal.field);
    const engineActive = isEngineActiveAssumptionField(field);
    const governanceNote = engineActive
      ? "Engine-active calculation input."
      : "Informational metadata only; not consumed by the current engine.";
    const numericValue = typeof proposal.proposedValue === "number" ? proposal.proposedValue : null;
    const textValue = numericValue === null ? String(proposal.proposedValue) : undefined;
    const existing = assumptionState.find((assumption) => assumption.productId === selectedProductId && assumption.field === field);
    const localId = existing?.id ?? `ai-${selectedProductId}-${proposal.field.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`;
    const nextBase: MutableAssumption = {
      ...(existing ?? {
        id: localId,
        productId: selectedProductId,
        driver: proposal.field.toLowerCase().includes("rate") || proposal.field.toLowerCase().includes("beta") ? "Rate pass-through" : "Product configuration",
        field,
        value: numericValue ?? 0,
        unit: proposal.unit,
        owner: products.find((product) => product.id === selectedProductId)?.owner ?? "Treasury review",
        version: 0,
        material: engineActive,
        updatedAt: "2026-09-26",
        confidence: proposal.confidence,
        status: "draft" as ReviewStatus,
        source: proposal.sourceReference,
        sourceType: proposal.sourceType,
        evidence: proposal.sourceExcerpt,
      }),
      value: numericValue ?? existing?.value ?? 0,
      textValue,
      unit: proposal.unit,
      confidence: proposal.confidence,
      status,
      source: proposal.sourceReference,
      sourceType: proposal.sourceType,
      evidence: proposal.sourceExcerpt,
      version: existing?.version ?? 0,
      material: engineActive,
      updatedAt: "2026-09-26",
      reviewComment: `${governanceNote} AI-extracted proposal reviewed by human: ${proposal.rationale}`,
    };
    setPersistenceStatus("saving");
    void (async () => {
      const listResponse = await fetch("/api/assumptions", { cache: "no-store" });
      if (!listResponse.ok) throw new Error("Assumption register unavailable");
      const list = await listResponse.json() as { assumptions?: Array<{ id: string; productId: string; assumptionType: string; version: number; status: string }> };
      const current = (list.assumptions ?? [])
        .filter((item) => item.productId === selectedProductId && item.assumptionType === field && item.status !== "superseded")
        .sort((left, right) => right.version - left.version)[0];
      const common = {
        confidence: proposal.confidence,
        status,
        sourceType: proposal.sourceType,
        sourceReference: proposal.sourceReference,
        sourceExcerpt: proposal.sourceExcerpt,
        unit: proposal.unit.slice(0, 40),
        actor: "demo-operator",
        reviewComment: `${governanceNote} Human-reviewed extraction: ${proposal.rationale}`,
      };
      const response = current ? await fetch("/api/assumptions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...common,
          id: current.id,
          numericValue,
          textValue: textValue ?? null,
          reason: "Human reviewed a grounded interview/document extraction",
          effectiveDate: "2026-09-26",
        }),
      }) : await fetch("/api/assumptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...common,
          productId: selectedProductId,
          assumptionType: field,
          numericValue,
          textValue: textValue ?? null,
          effectiveDate: "2026-09-26",
        }),
      });
      if (!response.ok) throw new Error("Extracted assumption could not be persisted");
      const payload = await response.json() as { assumption?: { version: number; status: string; numericValue: number | null; textValue: string | null } };
      if (!payload.assumption) throw new Error("Extracted assumption response was incomplete");
      const persistedStatus = payload.assumption.status === "approved" || payload.assumption.status === "rejected" || payload.assumption.status === "unknown" || payload.assumption.status === "draft"
        ? payload.assumption.status
        : status;
      const next: MutableAssumption = {
        ...nextBase,
        value: payload.assumption.numericValue ?? nextBase.value,
        textValue: payload.assumption.textValue ?? nextBase.textValue,
        status: persistedStatus,
        version: payload.assumption.version,
      };
      if (existing) setAssumptionHistory((historyItems) => [{ ...existing }, ...historyItems]);
      setAssumptionState((currentItems) => [...currentItems.filter((assumption) => assumption.id !== localId), next]);
      setCalculationDraftsConfirmed(false);
      setAudit((records) => [{ id: `audit-${Date.now()}`, title: `${field} · ${status}`, detail: `${proposal.sourceReference} · human-reviewed AI extraction · version ${payload.assumption!.version}`, time: "now", kind: status === "approved" ? "approval" : "edit" }, ...records]);
      setPersistenceStatus("saved");
      notify(`${field} marked ${status}; evidence and human decision were recorded.`);
    })().catch(() => {
      setPersistenceStatus("error");
      notify(`${field} could not be persisted. The governed book was not changed; refresh before running.`);
    });
  }, [assumptionState, interviewAnalysis, notify, selectedProductId]);

  const resetInterview = useCallback(() => {
    const interviewId = `INT-${crypto.randomUUID()}`;
    setActiveInterviewId(interviewId);
    setInterviewMessages(startingMessages(interviewId));
    setInterviewStep(0);
    setInterviewDocuments([]);
    setInterviewAnalysis(null);
    setPendingInterviewSave(null);
    setPersistenceStatus("ready");
    setAIError(null);
    notify("A new interview session started at the first question; prior evidence remains immutable.");
  }, [notify]);

  const setScenarioId = useCallback((id: string) => {
    const scenario = scenarios.find((item) => item.id === id);
    if (!scenario) return;
    setScenarioIdState(id);
    setScenarioNarrativeState(scenario.narrative);
    setScenarioInterpreted(true);
    setAmbiguitiesAccepted(scenario.ambiguities.length === 0);
    setVariantState("central");
    setFactorOverrides({});
    setFactorPathEdits({});
    setActiveScenarioDraftId(null);
    setScenarioInterpretation(null);
    setAIError(null);
  }, []);

  const setScenarioNarrative = useCallback((value: string) => {
    setScenarioNarrativeState(value);
    setScenarioInterpreted(false);
    setAmbiguitiesAccepted(false);
    setScenarioInterpretation(null);
    setFactorPathEdits({});
    setActiveScenarioDraftId(null);
    setAIError(null);
  }, []);

  const setHorizon = useCallback((months: number) => {
    setHorizonState(months);
    setScenarioInterpreted(false);
    setAmbiguitiesAccepted(false);
    setScenarioInterpretation(null);
    setFactorOverrides({});
    setFactorPathEdits({});
    setActiveScenarioDraftId(null);
    setAIError(null);
  }, []);

  const loadScenarioDraft = useCallback((id: string) => {
    const draft = savedScenarioDrafts.find((item) => item.id === id);
    if (!draft) return;
    const restoredVariant = scenarioVariantFromName(draft.name);
    const selectedScale = scenarioVariantMultiplier(restoredVariant);
    const groupedPaths = new Map<string, SavedScenarioDraft["factorPaths"]>();
    for (const path of draft.factorPaths) {
      const points = groupedPaths.get(path.riskFactorId) ?? [];
      points.push(path);
      groupedPaths.set(path.riskFactorId, points);
    }
    const centralOverrides: Record<string, number[]> = Object.fromEntries(riskFactors.map((factor) => [
      factor.id,
      Array.from({ length: draft.horizonMonths }, () => factor.baseValue),
    ]));
    const restoredPaths = [...groupedPaths].map(([factorId, unsorted]) => {
      const points = [...unsorted].sort((left, right) => left.month - right.month);
      const stored = points[0]!;
      const baseValue = riskFactors.find((factor) => factor.id === factorId)?.baseValue ?? stored.value;
      const monthlyValues = points.map((point) => baseValue + (point.value - baseValue) / selectedScale);
      centralOverrides[factorId] = monthlyValues;
      return {
        riskFactorId: factorId,
        unit: stored.unit,
        baseValue,
        monthlyValues,
        sourceSentence: stored.sourceSentence,
        interpretationRationale: `Resumed from saved draft ${draft.id}; persisted source and confidence were retained.`,
        confidence: stored.confidence,
        requiresConfirmation: points.some((point) => !point.userConfirmed),
      };
    });
    const factorsNeedingConfirmation = restoredPaths
      .filter((path) => path.requiresConfirmation)
      .map((path) => path.riskFactorId);

    setScenarioIdState("custom");
    setScenarioNarrativeState(draft.narrative);
    setHorizonState(draft.horizonMonths);
    setVariantState(restoredVariant);
    setFactorOverrides(restoredPaths.length ? centralOverrides : {});
    setFactorPathEdits({});
    setActiveScenarioDraftId(draft.id);
    setScenarioInterpreted(restoredPaths.length > 0);
    setAmbiguitiesAccepted(restoredPaths.length > 0 && factorsNeedingConfirmation.length === 0);
    setScenarioInterpretation(restoredPaths.length ? {
      scenarioTitle: draft.name.replace(/\s*·\s*(?:Mild|Central|Severe)\s+draft\s*$/i, ""),
      conciseSummary: `Resumed from ${draft.id}; persisted factor paths, evidence, confidence, and confirmation state are shown unchanged.`,
      horizonMonths: draft.horizonMonths,
      factorPaths: restoredPaths,
      ambiguities: factorsNeedingConfirmation.length ? [{
        description: "One or more saved factor paths still require explicit confirmation.",
        material: true,
        affectedRiskFactorIds: factorsNeedingConfirmation,
      }] : [],
      clarificationQuestions: factorsNeedingConfirmation.length
        ? ["Confirm or edit the saved factor paths before calculation."]
        : [],
      variants: [],
      excludedNarrativeItems: [],
      overallConfidence: restoredPaths.reduce((sum, path) => sum + path.confidence, 0) / restoredPaths.length,
    } : null);
    setAIError(null);
    notify(restoredPaths.length
      ? `${draft.name} restored with ${restoredPaths.length} persisted factor path${restoredPaths.length === 1 ? "" : "s"}.`
      : `${draft.name} restored. Interpret its narrative to create factor paths.`);
  }, [notify, savedScenarioDrafts]);

  const interpretScenario = useCallback(() => {
    const normalizedNarrative = scenarioNarrative.trim().replace(/\s+/g, " ").toLowerCase();
    const exactSeed = scenarios.find((item) => item.narrative.trim().replace(/\s+/g, " ").toLowerCase() === normalizedNarrative);
    setScenarioIdState(exactSeed?.id ?? "custom");
    setScenarioInterpreted(false);
    setAmbiguitiesAccepted(false);
    setFactorOverrides({});
    setFactorPathEdits({});
    setActiveScenarioDraftId(null);
    setScenarioInterpretation(null);
    setAIBusy("scenario");
    setAIError(null);
    void postJson<ScenarioInterpretation>("/api/ai/scenario", {
      narrative: scenarioNarrative,
      horizonMonths: horizon,
      availableRiskFactors: riskFactors.map((factor) => ({ id: factor.id, unit: factor.unit, baseValue: factor.baseValue })),
    }).then((interpretation) => {
      const overrides: Record<string, number[]> = {};
      if (!exactSeed) {
        for (const factor of riskFactors) overrides[factor.id] = Array.from({ length: horizon }, () => factor.baseValue);
      }
      for (const path of interpretation.factorPaths) {
        const id = aiToEngineFactor[path.riskFactorId] ?? path.riskFactorId.replaceAll("_", "-");
        if (riskFactors.some((factor) => factor.id === id)) overrides[id] = path.monthlyValues;
      }
      setScenarioInterpretation(interpretation);
      setFactorOverrides(overrides);
      setScenarioInterpreted(true);
      // A fresh model interpretation is always a proposal. Even when the model
      // reports no ambiguity, a human must confirm the exact paths before the
      // deterministic engine can consume them.
      setAmbiguitiesAccepted(false);
      notify(`${aiMode === "openai" ? "OpenAI" : "Deterministic demo"} interpretation validated against the scenario schema.`);
    }).catch((error: unknown) => {
      setAIError(error instanceof Error ? error.message : "Scenario interpretation failed; the narrative is preserved.");
      setScenarioInterpreted(false);
      setAmbiguitiesAccepted(false);
    }).finally(() => setAIBusy((current) => current === "scenario" ? null : current));
  }, [aiMode, horizon, notify, scenarioNarrative]);

  const acceptAmbiguities = useCallback(() => {
    setAmbiguitiesAccepted(true);
    notify("All current factor paths confirmed; the decision will be retained with the next saved draft or run.");
  }, [notify]);

  const confirmCalculationAssumptions = useCallback(() => {
    const blockers = calculationAssumptionIssues.filter((assumption) => assumption.status === "unknown" || assumption.status === "rejected");
    if (blockers.length) {
      notify("Resolve unknown or rejected calculation assumptions in the Hypothesis Book before running.");
      return;
    }
    setCalculationDraftsConfirmed(true);
    notify("Current draft calculation assumptions explicitly confirmed for the next run snapshot.");
  }, [calculationAssumptionIssues, notify]);

  const saveScenarioDraft = useCallback(async () => {
    const seed = pathSeedForScenario({ scenarioId, narrative: scenarioNarrative, horizon, factorOverrides, interpretation: scenarioInterpretation, currentRun });
    const paths = scenarioInterpreted ? buildFactorPaths(seed, variant, factorOverrides, horizon) : [];
    const uniquePaths = paths.map((path) => {
      const interpreted = scenarioInterpretation?.factorPaths.find((item) =>
        (aiToEngineFactor[item.riskFactorId] ?? item.riskFactorId.replaceAll("_", "-")) === path.riskFactorId);
      const provenance = factorPathProvenance(
        interpreted?.sourceSentence ?? path.sourceSentence,
        interpreted?.confidence ?? path.confidence,
        factorPathEdits[path.riskFactorId],
      );
      return {
        riskFactorId: path.riskFactorId,
        monthlyValues: paths.filter((item) => item.riskFactorId === path.riskFactorId).map((item) => item.value),
        unit: path.unit,
        sourceSentence: provenance.sourceSentence,
        confidence: provenance.confidence,
        userConfirmed: ambiguitiesAccepted,
      };
    }).filter((path, index, all) => all.findIndex((item) => item.riskFactorId === path.riskFactorId) === index);
    setPersistenceStatus("saving");
    try {
      const draftId = `DRAFT-${scenarioId}-${Date.now()}`;
      const response = await fetch("/api/scenarios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: draftId,
          name: `${seed.name} · ${variant[0].toUpperCase()}${variant.slice(1)} draft`,
          narrative: scenarioNarrative,
          horizonMonths: horizon,
          version: 1,
          factorPaths: uniquePaths,
          actor: scenarioActor,
        }),
      });
      const payload = await response.json() as {
        scenario?: Omit<SavedScenarioDraft, "factorPaths"> & {
          factorPaths: Array<{
            riskFactorId: string;
            monthlyValues: number[];
            unit: string;
            sourceSentence: string;
            confidence: number;
            userConfirmed: boolean;
          }>;
        };
        error?: string;
      };
      if (!response.ok || !payload.scenario) throw new Error(payload.error ?? "Scenario draft could not be saved.");
      const savedDraft: SavedScenarioDraft = {
        ...payload.scenario,
        factorPaths: payload.scenario.factorPaths.flatMap((path) => path.monthlyValues.map((value, index) => ({
          riskFactorId: path.riskFactorId,
          month: index + 1,
          value,
          unit: path.unit,
          sourceSentence: path.sourceSentence,
          confidence: path.confidence,
          userConfirmed: path.userConfirmed,
        }))),
      };
      setSavedScenarioDrafts((current) => [savedDraft, ...current.filter((item) => item.id !== savedDraft.id)]);
      setActiveScenarioDraftId(savedDraft.id);
      setPersistenceStatus("saved");
      setAudit((records) => [{ id: `audit-${Date.now()}`, title: "Scenario draft saved", detail: `${uniquePaths.length} factor paths · ${horizon}-month horizon`, time: "now", kind: "edit" }, ...records]);
      notify("Scenario draft, paths, and review state saved to the local audit store.");
    } catch (error) {
      setPersistenceStatus("error");
      notify(error instanceof Error ? error.message : "Scenario draft could not be saved.");
      throw error;
    }
  }, [ambiguitiesAccepted, currentRun, factorOverrides, factorPathEdits, horizon, notify, scenarioId, scenarioInterpretation, scenarioInterpreted, scenarioNarrative, variant]);

  const runCurrentScenario = useCallback(async () => {
    if (persistenceStatus === "saving" || persistenceStatus === "error") {
      notify(persistenceStatus === "saving"
        ? "Wait for the governed change to finish saving before calculation."
        : "A governed change failed to save. Refresh or retry it before calculation.");
      throw new Error("Governed state is not safely persisted.");
    }
    if (!scenarioInterpreted || !ambiguitiesAccepted) {
      notify("Resolve or explicitly accept every material ambiguity before calculation.");
      throw new Error("Scenario interpretation is not confirmed.");
    }
    if (!calculationAssumptionsConfirmed) {
      notify(calculationAssumptionBlockers.length
        ? "Resolve unknown or rejected calculation assumptions before calculation."
        : "Confirm all current draft calculation assumptions before calculation.");
      throw new Error("Calculation assumptions are not confirmed.");
    }
    const seed = pathSeedForScenario({ scenarioId, narrative: scenarioNarrative, horizon, factorOverrides, interpretation: scenarioInterpretation, currentRun });
    const persistedPaths = buildFactorPaths(seed, variant, factorOverrides, horizon);
    const scenarioName = `${seed.name} · ${variant[0].toUpperCase()}${variant.slice(1)}`;
    const scenarioPaths = persistedPaths.map((path) => {
      const interpreted = scenarioInterpretation?.factorPaths.find((item) =>
        (aiToEngineFactor[item.riskFactorId] ?? item.riskFactorId.replaceAll("_", "-")) === path.riskFactorId);
      const provenance = factorPathProvenance(
        interpreted?.sourceSentence ?? path.sourceSentence,
        interpreted?.confidence ?? path.confidence,
        factorPathEdits[path.riskFactorId],
      );
      return {
        riskFactorId: path.riskFactorId,
        monthlyValues: persistedPaths.filter((item) => item.riskFactorId === path.riskFactorId).map((item) => item.value),
        unit: path.unit,
        sourceSentence: provenance.sourceSentence,
        confidence: provenance.confidence,
        userConfirmed: true as const,
      };
    }).filter((path, index, all) => all.findIndex((item) => item.riskFactorId === path.riskFactorId) === index);
    const scenarioIsUnchanged = currentRun.scenario.name === scenarioName
      && currentRun.scenario.narrative === scenarioNarrative
      && currentRun.scenario.horizonMonths === horizon
      && currentRun.confirmedFactorPaths.length === scenarioPaths.reduce((total, path) => total + path.monthlyValues.length, 0)
      && scenarioPaths.every((path) => path.monthlyValues.every((value, index) => {
        const existing = currentRun.confirmedFactorPaths.find((item) => item.riskFactorId === path.riskFactorId && item.month === index + 1);
        return existing
          && Math.round(existing.value * 1_000_000) === Math.round(value * 1_000_000)
          && existing.unit === path.unit
          && existing.sourceSentence === path.sourceSentence
          && existing.confidence === path.confidence
          && existing.userConfirmed;
      }));
    const assumptionConfirmations = assumptionState
      .filter((assumption) => calculationAssumptionFields.has(assumption.field) && assumption.status === "draft")
      .map((assumption) => ({ productId: assumption.productId, assumptionType: assumption.field, version: assumption.version }));
    setPersistenceStatus("saving");
    try {
      const response = await fetch("/api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actor: scenarioActor,
          assumptionConfirmations,
          ...(scenarioIsUnchanged
            ? { scenarioId: currentRun.scenario.id }
            : {
                scenario: {
                  id: `demo-${scenarioId}-${variant}-${Date.now()}`,
                  name: scenarioName,
                  narrative: scenarioNarrative,
                  horizonMonths: horizon,
                  version: 1,
                  factorPaths: scenarioPaths,
                },
              }),
        }),
      });
      const payload = await response.json() as { output?: ScenarioRunOutput; error?: string };
      if (!response.ok || !payload.output) throw new Error(payload.error ?? "Scenario run could not be persisted.");
      const output = payload.output;
      setPreviousRun(currentRun);
      setCurrentRun(output);
      setAudit((records) => [{ id: `audit-${Date.now()}`, title: `${output.run.scenarioId} completed`, detail: `${output.run.engineVersion} · snapshot ${output.run.assumptionSnapshotVersion}`, time: "now", kind: "run" }, ...records]);
      setPersistenceStatus("saved");
      notify(`${output.run.id} completed. Results reconcile to the cent and the same run was persisted.`);
      return output;
    } catch (error) {
      setPersistenceStatus("error");
      notify(error instanceof Error ? error.message : "Scenario run failed; no result was replaced.");
      throw error;
    }
  }, [ambiguitiesAccepted, assumptionState, calculationAssumptionBlockers.length, calculationAssumptionsConfirmed, currentRun, factorOverrides, factorPathEdits, horizon, notify, persistenceStatus, scenarioId, scenarioInterpretation, scenarioInterpreted, scenarioNarrative, variant]);

  const setFactorPath = useCallback((factorId: string, values: number[]) => {
    setFactorOverrides((current) => ({ ...current, [factorId]: values }));
    setFactorPathEdits((current) => ({
      ...current,
      [factorId]: { actor: scenarioActor, editedAt: new Date().toISOString() },
    }));
    setActiveScenarioDraftId(null);
    setAmbiguitiesAccepted(false);
    notify("Factor path edited. Confirm all current paths before saving or running.");
  }, [notify]);

  const setVariant = useCallback((value: ScenarioVariant) => {
    setVariantState(value);
    setActiveScenarioDraftId(null);
    setAmbiguitiesAccepted(false);
    notify("Scenario variant changed. Confirm all current paths before saving or running.");
  }, [notify]);

  const setBetaOverride = useCallback(async (productId: string, value: number) => {
    const id = `${productId}-beta-mid`;
    const target = assumptionState.find((assumption) => assumption.id === id);
    if (!target) throw new Error("The middle-beta assumption is unavailable.");
    const reviewComment = "What-if edit from Outcomes";
    try {
      const persisted = await persistAssumption(target, { value, status: "draft", reviewComment });
      setAssumptionHistory((history) => [{ ...target }, ...history]);
      setAssumptionState((current) => current.map((assumption) => assumption.id === id
        ? { ...assumption, value, status: "draft", reviewComment, version: persisted.version, updatedAt: "2026-09-26" }
        : assumption));
      setCalculationDraftsConfirmed(false);
      setAudit((records) => [{ id: `audit-${Date.now()}`, title: `${target.field} · Parameter edited`, detail: `${target.productId} · version ${persisted.version}`, time: "now", kind: "edit" }, ...records]);
      notify("Beta draft saved and versioned. Rerun the scenario to see the delta.");
    } catch (error) {
      notify("Beta draft was not saved; the current run and governed book remain unchanged.");
      throw error;
    }
  }, [assumptionState, notify, persistAssumption]);

  const createFollowUp = useCallback(async () => {
    const question = historicalPopulationQuestion;
    setPersistenceStatus("saving");
    try {
      const response = await fetch("/api/follow-ups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: "retail-savings",
          owner: "Elena Ruiz",
          question,
          actor: "demo-operator",
        }),
      });
      const payload = await response.json() as { followUp?: BusinessFollowUpRecord };
      if (!response.ok || !payload.followUp) throw new Error("Follow-up persistence failed");
      setBusinessFollowUps((current) => [
        payload.followUp!,
        ...current.filter((item) => item.id !== payload.followUp!.id),
      ]);
      setFollowUpCreated(true);
      setAudit((records) => [{ id: `audit-${Date.now()}`, title: "Business-owner question created", detail: `${question} · Elena Ruiz`, time: "now", kind: "follow-up" }, ...records]);
      setPersistenceStatus("saved");
      notify("Follow-up assigned to Elena Ruiz and persisted.");
      return true;
    } catch {
      setPersistenceStatus("error");
      notify("The follow-up was not saved. Retry before leaving Backtest Lab.");
      return false;
    }
  }, [notify]);

  const declineCalibration = useCallback(() => {
    setCalibrationDeclined(true);
    notify("Calibration suggestion declined; assumptions remain unchanged.");
  }, [notify]);

  const requestCalibrationReview = useCallback((deterministicMetrics: unknown, currentAssumptions: unknown, historicalContext?: string) => {
    setAIBusy("calibration");
    setAIError(null);
    void postJson<CalibrationReview>("/api/ai/calibration", { deterministicMetrics, currentAssumptions, historicalContext })
      .then((review) => setCalibrationReview(review))
      .catch((error: unknown) => setAIError(error instanceof Error ? error.message : "Calibration review is temporarily unavailable."))
      .finally(() => setAIBusy((current) => current === "calibration" ? null : current));
  }, []);

  const comparisonRun = useMemo(() => severeComparisonFromRun(currentRun), [currentRun]);

  const value: StudioContextValue = {
    aiMode, aiBusy, aiError, interviewAnalysis, reviewInterviewProposal, scenarioInterpretation, calibrationReview, requestCalibrationReview, persistenceStatus,
    selectedProductId, setSelectedProductId, assumptions: assumptionState, assumptionHistory, updateAssumption,
    activeInterviewId, interviewMessages, evidenceDocuments, attachInterviewDocument, interviewStep, interviewComplete: interviewStep >= INTERVIEW_QUESTIONS.length,
    answerInterview, retryInterviewSave, interviewSavePending: pendingInterviewSave !== null, resetInterview,
    scenarioId, setScenarioId, scenarioNarrative, setScenarioNarrative,
    scenarioInterpreted, interpretScenario, saveScenarioDraft, savedScenarioDrafts, activeScenarioDraftId, loadScenarioDraft, ambiguitiesAccepted, acceptAmbiguities,
    calculationAssumptionIssues, calculationAssumptionsConfirmed, confirmCalculationAssumptions,
    variant, setVariant, factorOverrides, factorPathEdits, setFactorPath, horizon, setHorizon,
    currentRun, previousRun, comparisonRun, runCurrentScenario, betaOverrides: betaValues, setBetaOverride,
    audit, businessFollowUps, followUpCreated, createFollowUp, calibrationDeclined, declineCalibration, toast, notify,
  };

  return <StudioContext.Provider value={value}>{children}<AnimatePresence>{toast && <motion.div className="toast" role="status" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}>{toast}</motion.div>}</AnimatePresence></StudioContext.Provider>;
}

export function useStudio() {
  const value = useContext(StudioContext);
  if (!value) throw new Error("useStudio must be used within StudioProvider");
  return value;
}
