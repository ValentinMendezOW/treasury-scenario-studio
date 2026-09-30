import type {
  CalibrationReview,
  ExecutiveNarrative,
  ProductInterviewExtraction,
  ScenarioCopilotFact,
  ScenarioCopilotResponse,
  ScenarioInterpretation,
} from "./contracts";
import { DEFAULT_RISK_FACTOR_IDS, riskFactorIdsFrom } from "./grounding";
import type { AIProvider, AIProviderRequest, AIProviderResponse } from "./provider";
import { extractUntrustedSections, type UntrustedSection } from "./security";

type SourceType = ProductInterviewExtraction["evidenceReferences"][number]["sourceType"];

function sentences(value: string) {
  // Treat decimal points as part of a token so evidence such as "beta is
  // 0.62" is not split into a false value of zero and a truncated excerpt.
  return (value.match(/(?:\d+(?:\.\d+)+|[^.!?\n])+[.!?]?/g) ?? [value])
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function sourceSentence(value: string, pattern?: RegExp) {
  const candidates = sentences(value);
  const match = pattern ? candidates.find((sentence) => pattern.test(sentence)) : candidates[0];
  return (match ?? candidates[0] ?? "Supplied scenario narrative").slice(0, 600);
}

function sourceType(sectionId: string): SourceType | undefined {
  if (sectionId === "interview-transcript") return "interview";
  if (sectionId.startsWith("document-")) return "document";
  return undefined;
}

function percentageOrDecimal(sentence: string) {
  const withoutTurnLabel = sentence.replace(/^\[[^\]]+\]\s*(?:USER|ASSISTANT)\s*:\s*/i, "");
  const marker = withoutTurnLabel.search(/pass[- ]through|\bbeta\b/i);
  const relevantText = marker >= 0 ? withoutTurnLabel.slice(marker) : withoutTurnLabel;
  if (/forty[- ]two percent/i.test(relevantText)) return 0.42;
  const match = relevantText.match(/(\d+(?:\.\d+)?|\.\d+)\s*(%|percent)?/i);
  if (!match) return undefined;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return undefined;
  return match[2] || value > 1 ? value / 100 : value;
}

function monthCount(sentence: string) {
  const match = sentence.match(/\b(one|two|three|four|five|six|\d+)\s*[- ]?months?\b/i);
  if (!match) return undefined;
  const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
  const value = words[match[1]!.toLowerCase()] ?? Number(match[1]);
  return Number.isSafeInteger(value) ? value : undefined;
}

function buildProductExtraction(
  inputSections: readonly UntrustedSection[],
): ProductInterviewExtraction {
  const assumptions: ProductInterviewExtraction["identifiedAssumptions"] = [];
  const evidence = new Map<string, ProductInterviewExtraction["evidenceReferences"][number]>();

  function addAssumption(
    section: UntrustedSection,
    excerpt: string,
    assumption: Omit<
      ProductInterviewExtraction["identifiedAssumptions"][number],
      "sourceReference" | "sourceExcerpt" | "sourceType" | "requiresHumanApproval"
    >,
  ) {
    const type = sourceType(section.id);
    if (!type) return;
    assumptions.push({
      ...assumption,
      sourceType: type,
      sourceReference: section.id,
      sourceExcerpt: excerpt,
      requiresHumanApproval: true,
    });
    if (!evidence.has(section.id)) {
      evidence.set(section.id, { reference: section.id, sourceType: type, excerpt });
    }
  }

  for (const section of inputSections) {
    if (!sourceType(section.id)) continue;

    const referenceExcerpt = sentences(section.content).find((item) =>
      /policy rate|overnight|\bsofr\b|prime rate/i.test(item),
    );
    if (referenceExcerpt) {
      const proposedValue = /\bsofr\b/i.test(referenceExcerpt)
        ? "sofr"
        : /prime rate/i.test(referenceExcerpt)
          ? "prime-rate"
          : "policy-rate";
      addAssumption(section, referenceExcerpt, {
        field: "referenceRateId",
        proposedValue,
        unit: "risk-factor identifier",
        confidence: 0.92,
        rationale: "The source explicitly names the product's reference-rate driver.",
      });
    }

    const betaExcerpt = sentences(section.content).find((item) => /pass[- ]through|\bbeta\b/i.test(item));
    const beta = betaExcerpt ? percentageOrDecimal(betaExcerpt) : undefined;
    if (betaExcerpt && beta !== undefined) {
      addAssumption(section, betaExcerpt, {
        field: "betaMid",
        proposedValue: beta,
        unit: "decimal",
        confidence: 0.84,
        rationale: "The source gives an explicit middle pass-through estimate.",
      });
    }

    const lagExcerpt = sentences(section.content).find((item) =>
      /\blag\b|convergence|flow through|within\s+(?:one|two|three|four|five|six|\d+)\s*[- ]?months?/i.test(item),
    );
    const lag = lagExcerpt ? monthCount(lagExcerpt) : undefined;
    if (lagExcerpt && lag !== undefined) {
      addAssumption(section, lagExcerpt, {
        field: "lagMonths",
        proposedValue: lag,
        unit: "months",
        confidence: 0.88,
        rationale: "The source states a monthly repricing or convergence lag.",
      });
    }

    const pricingExcerpt = sentences(section.content).find((item) =>
      /administered by the bank|bank[- ]set/i.test(item),
    );
    if (pricingExcerpt) {
      addAssumption(section, pricingExcerpt, {
        field: "priceSetter",
        proposedValue: "bank",
        unit: "category",
        confidence: 0.9,
        rationale: "The source explicitly says the bank administers pricing.",
      });
    }
  }

  const found = new Set(assumptions.map((assumption) => assumption.field));
  const missingRequiredFields = ["referenceRateId", "betaMid", "lagMonths"]
    .filter((field) => !found.has(field));
  return {
    productSummary: assumptions.length > 0
      ? `The supplied sources support ${assumptions.length} reviewable product assumption${assumptions.length === 1 ? "" : "s"}.`
      : "No supported product assumptions were identified in the supplied source data.",
    identifiedAssumptions: assumptions,
    missingRequiredFields,
    contradictions: [],
    recommendedFollowUps: missingRequiredFields.length > 0
      ? [`Confirm the missing fields: ${missingRequiredFields.join(", ")}.`]
      : [],
    confidence: assumptions.length > 0 ? 0.82 : 0.2,
    evidenceReferences: [...evidence.values()],
  };
}

const pathTemplates: Record<string, { baseValue: number; unit: string; easing: number[]; rising: number[] }> = {
  "policy-rate": {
    baseValue: 0.0525,
    unit: "decimal rate",
    easing: [0.05, 0.0475, 0.045, 0.0425, 0.04, 0.0375, 0.0375, 0.0375, 0.0375, 0.0375, 0.0375, 0.0375],
    rising: [0.055, 0.0575, 0.06, 0.06, 0.06, 0.06, 0.06, 0.06, 0.06, 0.06, 0.06, 0.06],
  },
  sofr: {
    baseValue: 0.0531,
    unit: "decimal rate",
    easing: [0.0506, 0.0481, 0.0456, 0.0431, 0.0406, 0.0381, 0.0381, 0.0381, 0.0381, 0.0381, 0.0381, 0.0381],
    rising: [0.0556, 0.0581, 0.0606, 0.0606, 0.0606, 0.0606, 0.0606, 0.0606, 0.0606, 0.0606, 0.0606, 0.0606],
  },
  "prime-rate": {
    baseValue: 0.085,
    unit: "decimal rate",
    easing: [0.0825, 0.08, 0.0775, 0.075, 0.0725, 0.07, 0.07, 0.07, 0.07, 0.07, 0.07, 0.07],
    rising: [0.0875, 0.09, 0.0925, 0.0925, 0.0925, 0.0925, 0.0925, 0.0925, 0.0925, 0.0925, 0.0925, 0.0925],
  },
  "mortgage-rate": {
    baseValue: 0.0675,
    unit: "decimal rate",
    easing: [0.066, 0.0645, 0.063, 0.0615, 0.06, 0.0585, 0.0575, 0.0565, 0.0555, 0.0555, 0.0555, 0.0555],
    rising: [0.069, 0.0705, 0.072, 0.0735, 0.0735, 0.0735, 0.0735, 0.0735, 0.0735, 0.0735, 0.0735, 0.0735],
  },
  "competitor-rate": {
    baseValue: 0.045,
    unit: "decimal rate",
    easing: [0.047, 0.047, 0.0465, 0.0448, 0.043, 0.0415, 0.04, 0.039, 0.0382, 0.0376, 0.0372, 0.0368],
    rising: [0.047, 0.049, 0.051, 0.053, 0.053, 0.053, 0.053, 0.053, 0.053, 0.053, 0.053, 0.053],
  },
  "prepayment-index": {
    baseValue: 0.85,
    unit: "index",
    easing: [0.86, 0.88, 0.92, 0.98, 1.05, 1.12, 1.18, 1.22, 1.25, 1.27, 1.28, 1.3],
    rising: [0.82, 0.76, 0.7, 0.63, 0.63, 0.63, 0.63, 0.63, 0.63, 0.63, 0.63, 0.63],
  },
};

function resizePath(values: readonly number[], horizonMonths: number) {
  return Array.from(
    { length: horizonMonths },
    (_, index) => values[index] ?? values.at(-1) ?? 0,
  );
}

function buildScenario(
  narrative: string,
  horizonMonths: number,
  allowedRiskFactorIds: ReadonlySet<string>,
): ScenarioInterpretation {
  const easing = /cuts?|easing|declin|fall|lower/i.test(narrative);
  const rising = /\brise|rising|higher|increase/i.test(narrative);
  const rateSentence = sourceSentence(narrative, /central bank|policy rate|rates?\s+(?:cut|rise|fall|declin)|rate pressure/i);
  const competitionSentence = sentences(narrative).find((item) => /competition|competitor|deposit offers?/i.test(item));
  const prepaymentSentence = sentences(narrative).find((item) => /prepayment/i.test(item));
  const factorPaths: ScenarioInterpretation["factorPaths"] = [];

  function addPath(id: string, evidence: string, requiresConfirmation: boolean) {
    if (!allowedRiskFactorIds.has(id) || factorPaths.some((path) => path.riskFactorId === id)) return;
    const template = pathTemplates[id] ?? {
      baseValue: 0,
      unit: "index",
      easing: Array(12).fill(0),
      rising: Array(12).fill(0),
    };
    const values = easing ? template.easing : rising ? template.rising : Array(12).fill(template.baseValue);
    factorPaths.push({
      riskFactorId: id,
      unit: template.unit,
      baseValue: template.baseValue,
      monthlyValues: resizePath(values, horizonMonths),
      sourceSentence: evidence,
      interpretationRationale: easing || rising
        ? "The deterministic mock maps the stated direction to a visible monthly proposal for review."
        : "The path remains flat because direction or magnitude is not sufficiently specified.",
      confidence: requiresConfirmation ? 0.55 : 0.88,
      requiresConfirmation,
    });
  }

  if (/rate|central bank|policy/i.test(narrative)) {
    addPath("policy-rate", rateSentence, !(easing || rising));
  }
  if (/\bsofr\b/i.test(narrative)) addPath("sofr", sourceSentence(narrative, /\bsofr\b/i), false);
  if (/prime rate/i.test(narrative)) addPath("prime-rate", sourceSentence(narrative, /prime rate/i), false);
  if (competitionSentence) addPath("competitor-rate", competitionSentence, !/\d/.test(competitionSentence));
  if (prepaymentSentence) addPath("prepayment-index", prepaymentSentence, !/\d/.test(prepaymentSentence));

  if (factorPaths.length === 0) {
    const fallbackId = [...allowedRiskFactorIds][0];
    if (fallbackId) addPath(fallbackId, sourceSentence(narrative), true);
  }

  const ambiguousIds = factorPaths
    .filter((path) => path.requiresConfirmation)
    .map((path) => path.riskFactorId);
  const policyPath = factorPaths.find((path) => path.riskFactorId === "policy-rate");
  const variants: ScenarioInterpretation["variants"] = policyPath && easing
    ? [
        {
          id: "mild",
          name: "Mild",
          description: "A less pronounced easing path for comparison.",
          factorPathOverrides: [{
            riskFactorId: "policy-rate",
            monthlyValues: resizePath([0.0508, 0.0492, 0.0475, 0.0458, 0.0442, 0.0425], horizonMonths),
          }],
        },
        {
          id: "central",
          name: "Central",
          description: "The literal central interpretation.",
          factorPathOverrides: [],
        },
        {
          id: "severe",
          name: "Severe",
          description: "A more pronounced easing path for comparison.",
          factorPathOverrides: [{
            riskFactorId: "policy-rate",
            monthlyValues: resizePath([0.0492, 0.0458, 0.0425, 0.0392, 0.0358, 0.0325], horizonMonths),
          }],
        },
      ]
    : [];

  return {
    scenarioTitle: easing
      ? "Rate easing scenario"
      : rising
        ? "Rising-rate scenario"
        : "Scenario requiring clarification",
    conciseSummary: easing || rising
      ? "The supplied narrative was translated into bounded monthly factor-path proposals."
      : "The narrative does not fully specify direction, magnitude, and timing.",
    horizonMonths,
    factorPaths,
    ambiguities: ambiguousIds.length > 0
      ? [{
          description: "At least one narrative movement lacks a quantified magnitude or timing.",
          material: true,
          affectedRiskFactorIds: ambiguousIds,
        }]
      : [],
    clarificationQuestions: ambiguousIds.length > 0
      ? ["What magnitude and timing should be confirmed for the flagged factor paths?"]
      : [],
    variants,
    excludedNarrativeItems: [],
    overallConfidence: ambiguousIds.length > 0 ? 0.58 : 0.86,
  };
}

function parseSectionJson(sections: readonly UntrustedSection[], id: string) {
  const value = sections.find((section) => section.id === id)?.content;
  if (!value) return undefined;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function findNamedValue(value: unknown, names: ReadonlySet<string>): unknown {
  if (!value || typeof value !== "object") return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findNamedValue(item, names);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  for (const [key, item] of Object.entries(value)) {
    if (names.has(key.toLowerCase())) return item;
  }
  for (const item of Object.values(value)) {
    const found = findNamedValue(item, names);
    if (found !== undefined) return found;
  }
  return undefined;
}

function namedFiniteNumber(value: unknown, ...names: string[]) {
  const found = findNamedValue(value, new Set(names.map((name) => name.toLowerCase())));
  return typeof found === "number" && Number.isFinite(found) ? found : undefined;
}

function namedString(value: unknown, ...names: string[]) {
  const found = findNamedValue(value, new Set(names.map((name) => name.toLowerCase())));
  return typeof found === "string" && found.trim() ? found.trim().slice(0, 120) : undefined;
}

function buildCalibrationReview(
  deterministicMetrics: unknown,
  currentAssumptions: unknown,
): CalibrationReview {
  const mae = namedFiniteNumber(deterministicMetrics, "mae", "meanAbsoluteError", "clientRateMae");
  const threshold = namedFiniteNumber(deterministicMetrics, "threshold", "maeThreshold");
  const directionalAccuracy = namedFiniteNumber(
    deterministicMetrics,
    "directionalAccuracy",
    "directionAccuracy",
  );
  const missingObservations = namedFiniteNumber(deterministicMetrics, "missingObservations", "missingCount");
  const period = namedString(
    deterministicMetrics,
    "affectedHistoricalPeriod",
    "historicalPeriod",
    "period",
  ) ?? "Supplied backtest period";
  const betaMid = namedFiniteNumber(currentAssumptions, "betaMid", "middleBeta");
  const isException = mae !== undefined && threshold !== undefined && mae > threshold;

  const summaryParts = [
    mae === undefined ? "No MAE value was supplied." : `The supplied MAE is ${mae}.`,
    directionalAccuracy === undefined
      ? "Directional accuracy was not supplied."
      : `The supplied directional accuracy is ${directionalAccuracy}.`,
  ];
  return {
    performanceSummary: summaryParts.join(" "),
    materialExceptions: isException
      ? [{
          metric: "client-rate MAE",
          observedValue: mae,
          threshold,
          explanation: "The supplied deterministic MAE exceeds the supplied review threshold.",
          affectedHistoricalPeriod: period,
        }]
      : [],
    proposedAdjustments: isException && betaMid !== undefined
      ? [{
          parameter: "betaMid",
          currentValue: betaMid,
          suggestedValue: "Re-estimate from the affected historical period",
          reason: "The supplied MAE exceeds its threshold; this parameter is a candidate for human review.",
          affectedHistoricalPeriod: period,
          expectedEffect: "Test whether a reviewed beta reduces the deterministic backtest exception.",
          requiresHumanApproval: true,
        }]
      : [],
    businessQuestions: isException
      ? ["Was pricing policy intentionally different during the affected period?"]
      : [],
    dataQualityFlags: missingObservations !== undefined && missingObservations > 0
      ? [{
          field: "backtest observations",
          issue: `${missingObservations} missing observations were reported in the supplied metrics.`,
          affectedHistoricalPeriod: period,
        }]
      : [],
    confidence: mae === undefined ? 0.3 : 0.78,
  };
}

function buildExecutiveNarrative(sections: readonly UntrustedSection[]): ExecutiveNarrative {
  const suppliedFacts = parseSectionJson(sections, "calculated-facts");
  const suppliedIds = Array.isArray(suppliedFacts)
    ? suppliedFacts.flatMap((item) => {
        if (!item || typeof item !== "object" || !("id" in item) || typeof item.id !== "string") return [];
        return [item.id];
      })
    : [];
  const selectedFactIds = [...new Set(suppliedIds)].slice(0, 4);
  while (selectedFactIds.length < 2) selectedFactIds.push(selectedFactIds.length ? "nii-change" : "scenario-nii");
  const suppliedProduct = sections.find((section) => section.id === "largest-adverse-product")?.content.trim();
  const product = suppliedProduct && !/\d/.test(suppliedProduct) ? suppliedProduct : "the leading adverse product";
  return {
    headline: "traceable-earnings-effect",
    selectedFactIds,
    interpretation: product === "No adverse product identified" ? "no-adverse-product" : "leading-adverse-product",
    chartReferences: ["Product-contribution waterfall", "Price / volume / interaction bridge"],
    limitation: "synthetic-domain-validation",
  };
}

function buildScenarioCopilot(sections: readonly UntrustedSection[]): ScenarioCopilotResponse {
  const question = sections.find((section) => section.id === "copilot-question")?.content
    .toLowerCase() ?? "";
  const page = sections.find((section) => section.id === "current-page")?.content.trim() ?? "/";
  const rawFacts = parseSectionJson(sections, "contextual-facts");
  const factKinds = new Set<ScenarioCopilotFact["kind"]>([
    "assumption",
    "scenario",
    "result",
    "methodology",
    "traceability",
    "status",
  ]);
  const facts = Array.isArray(rawFacts)
    ? rawFacts.flatMap((item): ScenarioCopilotFact[] => {
        if (!item || typeof item !== "object") return [];
        const candidate = item as Partial<ScenarioCopilotFact>;
        if (
          typeof candidate.id !== "string"
          || !candidate.kind
          || !factKinds.has(candidate.kind)
          || typeof candidate.label !== "string"
          || typeof candidate.statement !== "string"
          || typeof candidate.source !== "string"
        ) return [];
        return [candidate as ScenarioCopilotFact];
      })
    : [];

  const pageIntent: ScenarioCopilotResponse["intent"] = page === "/capture" || page === "/hypotheses"
    ? "assumptions"
    : page === "/scenarios"
      ? "scenario"
      : page === "/outcomes" || page === "/backtest"
        ? "results"
        : page === "/brief"
          ? "traceability"
          : "navigation";
  const intent: ScenarioCopilotResponse["intent"] = /weather|sports|email|transfer|trade|delete|password|secret|api key/i.test(question)
    ? "out-of-scope"
    : /trace|evidence|source|audit|lineage|why trust/i.test(question)
      ? "traceability"
      : /method|formula|calculate|calculation|engine|deterministic|model work/i.test(question)
        ? "methodology"
        : /result|impact|nii|driver|contribution|outcome|earnings/i.test(question)
          ? "results"
          : /scenario|factor path|rate path|variant|shock/i.test(question)
            ? "scenario"
            : /assumption|beta|lag|confidence|approval|hypothesis/i.test(question)
              ? "assumptions"
              : /where|next|navigate|show me|open|guide/i.test(question)
                ? "navigation"
                : pageIntent;

  const kindByIntent: Partial<Record<ScenarioCopilotResponse["intent"], ScenarioCopilotFact["kind"][]>> = {
    assumptions: ["assumption", "status", "traceability"],
    scenario: ["scenario", "status", "traceability"],
    results: ["result", "scenario", "traceability"],
    methodology: ["methodology", "traceability", "status"],
    traceability: ["traceability", "assumption", "scenario", "result"],
    navigation: ["status"],
  };
  const preferredKinds = kindByIntent[intent] ?? [];
  const words = (question.match(/[a-z][a-z-]{2,}/g) ?? [])
    .filter((word) => !["the", "this", "that", "what", "where", "which", "with"].includes(word));
  const selectedFactIds = intent === "out-of-scope"
    ? []
    : facts
        .map((fact, index) => {
          const kindRank = preferredKinds.indexOf(fact.kind);
          return {
            id: fact.id,
            index,
            score: (kindRank < 0 ? 0 : preferredKinds.length - kindRank) * 10
              + words.filter((word) => `${fact.label} ${fact.statement} ${fact.source}`.toLowerCase().includes(word)).length,
          };
        })
        .filter((item) => item.score > 0)
        .sort((left, right) => right.score - left.score || left.index - right.index)
        .slice(0, 4)
        .map((item) => item.id);

  const needsClarification = selectedFactIds.length === 0
    && ["assumptions", "scenario", "results", "traceability"].includes(intent);
  const answerByIntent: Record<Exclude<ScenarioCopilotResponse["intent"], "out-of-scope">, ScenarioCopilotResponse["answerCode"]> = {
    assumptions: "assumption-review",
    scenario: "scenario-review",
    results: "result-explanation",
    methodology: "methodology-explanation",
    traceability: "traceability-explanation",
    navigation: "navigation-guidance",
  };
  const headlineByIntent: Record<Exclude<ScenarioCopilotResponse["intent"], "out-of-scope">, ScenarioCopilotResponse["headlineCode"]> = {
    assumptions: "assumptions-to-review",
    scenario: "scenario-ready",
    results: "drivers-and-impact",
    methodology: "methodology-and-controls",
    traceability: "evidence-trace",
    navigation: "next-best-action",
  };
  const actionsByIntent: Record<Exclude<ScenarioCopilotResponse["intent"], "out-of-scope">, ScenarioCopilotResponse["nextActions"]> = {
    assumptions: ["open-capture", "open-hypotheses"],
    scenario: ["open-scenarios"],
    results: ["open-outcomes", "open-backtest"],
    methodology: ["open-brief"],
    traceability: ["open-hypotheses", "open-brief"],
    navigation: page === "/"
      ? ["open-capture"]
      : page === "/capture"
        ? ["open-hypotheses"]
        : page === "/hypotheses"
          ? ["open-scenarios"]
          : page === "/scenarios"
            ? ["open-outcomes"]
            : page === "/outcomes"
              ? ["open-backtest"]
              : ["open-brief"],
  };

  return {
    intent,
    headlineCode: intent === "out-of-scope"
      ? "outside-prototype-scope"
      : needsClarification
        ? "more-context-needed"
        : headlineByIntent[intent],
    answerCode: intent === "out-of-scope"
      ? "out-of-scope"
      : needsClarification
        ? "clarification-needed"
        : answerByIntent[intent],
    selectedFactIds,
    citationFactIds: selectedFactIds,
    nextActions: intent === "out-of-scope" ? [] : actionsByIntent[intent],
    needsClarification,
    humanReviewRequired: true,
    limitation: "synthetic-demonstration",
  };
}

const canonicalInterview = [
  "We price savings primarily from the policy rate and competitor offers.",
  "In the normal range, roughly forty-two percent of a move reaches customers.",
  "Pricing committee actions normally flow through within one month.",
].join(" ");
const canonicalDocument = [
  "Retail savings pricing is administered by the bank and reviewed monthly.",
  "The middle pass-through estimate is 0.62, with a two-month convergence lag.",
].join(" ");
const canonicalRapidNarrative = "Assume the central bank cuts rates by 150 basis points over the next six months, but deposit competition remains intense for another quarter and mortgage prepayments begin to rise.";

export const MOCK_PRODUCT_INTERVIEW = buildProductExtraction([
  { id: "interview-transcript", content: canonicalInterview },
]);
export const MOCK_DOCUMENT_EXTRACTION = buildProductExtraction([
  { id: "document-pricing-memo", content: canonicalDocument },
]);
export const MOCK_RAPID_EASING_SCENARIO = buildScenario(
  canonicalRapidNarrative,
  12,
  new Set(DEFAULT_RISK_FACTOR_IDS),
);
export const MOCK_AMBIGUOUS_SCENARIO = buildScenario(
  "Assume rates come under pressure next year.",
  12,
  new Set(DEFAULT_RISK_FACTOR_IDS),
);
export const MOCK_CALIBRATION_REVIEW = buildCalibrationReview(
  {
    mae: 0.0034,
    threshold: 0.002,
    directionalAccuracy: 0.88,
    affectedHistoricalPeriod: "2024-09 through 2025-02",
    missingObservations: 2,
  },
  { betaMid: 0.42 },
);

export class MockAIProvider implements AIProvider {
  readonly name = "mock";
  readonly mode = "mock" as const;

  async complete(request: AIProviderRequest): Promise<AIProviderResponse> {
    const sections = extractUntrustedSections(request.userPrompt)
      .filter((section) => section.id !== "invalid-model-response");
    let content: ProductInterviewExtraction | ScenarioInterpretation | CalibrationReview | ExecutiveNarrative | ScenarioCopilotResponse;

    switch (request.service) {
      case "product-interview":
        content = buildProductExtraction(sections);
        break;
      case "scenario-translation": {
        const narrative = sections.find((section) => section.id === "scenario-narrative")?.content
          ?? request.userPrompt;
        const requestedHorizon = Number(
          sections.find((section) => section.id === "requested-horizon-months")?.content ?? 12,
        );
        const available = parseSectionJson(sections, "server-approved-risk-factor-catalog");
        const allowed = available === undefined
          ? new Set<string>(DEFAULT_RISK_FACTOR_IDS)
          : riskFactorIdsFrom(available);
        content = buildScenario(
          narrative,
          Number.isInteger(requestedHorizon) && requestedHorizon >= 1 && requestedHorizon <= 60
            ? requestedHorizon
            : 12,
          allowed,
        );
        break;
      }
      case "calibration-review":
        content = buildCalibrationReview(
          parseSectionJson(sections, "deterministic-backtest-metrics"),
          parseSectionJson(sections, "current-assumptions"),
        );
        break;
      case "executive-narrative":
        content = buildExecutiveNarrative(sections);
        break;
      case "scenario-copilot":
        content = buildScenarioCopilot(sections);
        break;
    }

    return { content: structuredClone(content), model: "deterministic-mock-v2" };
  }
}
