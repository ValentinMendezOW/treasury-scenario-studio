import type {
  ScenarioCopilotFact,
  ScenarioCopilotRequest,
  ScenarioCopilotResponse,
} from "./contracts";

type CopilotIntent = ScenarioCopilotResponse["intent"];
type CopilotFactKind = ScenarioCopilotFact["kind"];

export const COPILOT_FACT_KINDS_BY_INTENT: Record<CopilotIntent, readonly CopilotFactKind[]> = {
  assumptions: ["assumption", "status", "traceability"],
  scenario: ["scenario", "status", "traceability"],
  results: ["result"],
  methodology: ["methodology", "traceability", "status"],
  traceability: ["traceability", "assumption", "scenario", "result"],
  navigation: ["status"],
  "out-of-scope": [],
};

export function classifyCopilotIntent(
  question: string,
  page: ScenarioCopilotRequest["page"],
): CopilotIntent {
  const normalized = question.toLowerCase();
  if (/weather|sports|email|transfer|trade|delete|password|secret|api key/.test(normalized)) return "out-of-scope";
  if (/trace|evidence|source|audit|lineage|why trust|come from/.test(normalized)) return "traceability";
  if (/(?:where|navigate|show me|open|guide).*(?:next|review|open)|\bnext\b/.test(normalized)) return "navigation";
  if (/method|formula|calculate|calculation|engine|deterministic|model work/.test(normalized)) return "methodology";
  if (/validation|validate|backtest|calibration|exception|adjustment|human decision|human review/.test(normalized)) return "results";
  if (/result|impact|nii|driver|contribution|outcome|earnings|executive|takeaway/.test(normalized)) return "results";
  if (/scenario|factor path|rate path|variant|shock/.test(normalized)) return "scenario";
  if (/assumption|beta|lag|confidence|approval|hypothesis/.test(normalized)) return "assumptions";
  if (/where|next|navigate|show me|open|guide/.test(normalized)) return "navigation";
  if (page === "/capture" || page === "/hypotheses") return "assumptions";
  if (page === "/scenarios") return "scenario";
  if (page === "/outcomes" || page === "/backtest") return "results";
  if (page === "/brief") return "traceability";
  return "navigation";
}

const stopWords = new Set(["the", "this", "that", "what", "where", "which", "with"]);

export function rankCopilotFacts(
  question: string,
  intent: CopilotIntent,
  facts: readonly ScenarioCopilotFact[],
) {
  const preferredKinds = COPILOT_FACT_KINDS_BY_INTENT[intent];
  const words = (question.toLowerCase().match(/[a-z][a-z-]{2,}/g) ?? [])
    .filter((word) => !stopWords.has(word));

  return facts
    .map((fact, index) => {
      const kindRank = preferredKinds.indexOf(fact.kind);
      const searchable = `${fact.id} ${fact.label} ${fact.statement} ${fact.source}`.toLowerCase();
      const keywordMatches = words.filter((word) => searchable.includes(word)).length;
      return {
        id: fact.id,
        index,
        score: kindRank < 0 ? 0 : keywordMatches * 100 + (preferredKinds.length - kindRank) * 10,
      };
    })
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, 4)
    .map((item) => item.id);
}
