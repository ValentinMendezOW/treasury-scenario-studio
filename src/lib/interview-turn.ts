export const INTERVIEW_QUESTIONS = [
  {
    id: "client-rate-sensitivity",
    text: "Is the savings client rate sensitive to interest-rate changes?",
    clarification: "This asks whether market-rate movements influence the rate paid to savings clients, even when the bank controls the timing or size of the change.",
  },
  {
    id: "volume-rate-sensitivity",
    text: "Is product volume sensitive to interest-rate changes?",
    clarification: "This asks whether balances tend to grow, decline, or migrate when market rates or the product's relative price change.",
  },
  {
    id: "reference-rate",
    text: "Which reference rate and tenor best represent the pricing decision?",
    clarification: "Name the market or policy rate the pricing team actually watches and, if relevant, its tenor.",
  },
  {
    id: "pricing-type",
    text: "Is the product fixed rate, floating rate, or administered?",
    clarification: "Choose whether the client rate is contractually fixed, mechanically linked to an index, or set at the bank's discretion.",
  },
  {
    id: "price-setter",
    text: "Who ultimately sets the client price: the market, the bank, or the contract?",
    clarification: "Identify the authority or mechanism that determines the client-facing rate.",
  },
  {
    id: "repricing-components",
    text: "Which components reprice: FTP only, FTP plus margin, or the full client rate?",
    clarification: "Describe which parts of the product economics move when rates change: internal transfer pricing, commercial margin, or the client rate itself.",
  },
  {
    id: "floors-and-caps",
    text: "Are there contractual or implicit floors and caps?",
    clarification: "State any explicit limit or observed business boundary that prevents the rate from moving below or above a level.",
  },
  {
    id: "pass-through-shape",
    text: "Does pass-through change with the absolute rate level, shock direction, or both?",
    clarification: "Pass-through is the share of a market-rate move reflected in the client rate. Say whether it depends on the level of rates, whether rates are rising or falling, or both.",
  },
  {
    id: "inflection-points",
    text: "What lower and upper inflection points should we use?",
    clarification: "Give the rate thresholds where pricing behavior or pass-through changes materially, or say that they still need to be estimated.",
  },
  {
    id: "beta-bands",
    text: "What are the betas below, between, and above those points?",
    clarification: "Beta is the fraction of a reference-rate move passed to the client. Provide the estimate for each rate band, or identify the bands that are unknown.",
  },
  {
    id: "repricing-lag",
    text: "How many months does it take pricing to converge?",
    clarification: "Give the typical number of months between a reference-rate move and the client rate reaching its expected response.",
  },
  {
    id: "balance-drivers",
    text: "What drives balance behavior?",
    clarification: "Describe the main reasons balances change, such as relative pricing, seasonality, customer mix, or contractual runoff.",
  },
  {
    id: "balance-migration",
    text: "Can balances migrate to another product, and if so where?",
    clarification: "Identify whether customers move funds to another product when pricing changes and name the likely destination.",
  },
  {
    id: "historical-evidence",
    text: "Which historical episodes support these judgments?",
    clarification: "Name a past rising- or falling-rate period that provides evidence for the stated pricing and balance behavior.",
  },
  {
    id: "judgment-versus-estimate",
    text: "Which elements are expert judgment versus empirically estimated?",
    clarification: "Separate assumptions based on stakeholder experience from those measured from historical data.",
  },
  {
    id: "confidence",
    text: "What confidence should be attached to the proposed assumptions?",
    clarification: "Give a high, medium, or low confidence assessment and briefly note the evidence gap behind it.",
  },
  {
    id: "approval-owner",
    text: "Who should approve these assumptions?",
    clarification: "Name the accountable function or governance body that should make the final approval decision.",
  },
] as const;

export type InterviewQuestionId = (typeof INTERVIEW_QUESTIONS)[number]["id"];
export type InterviewTurnDisposition =
  | "substantive-answer"
  | "clarification-request"
  | "small-talk"
  | "off-topic";

export const INTERVIEW_QUESTION_IDS = INTERVIEW_QUESTIONS.map((question) => question.id) as [
  InterviewQuestionId,
  ...InterviewQuestionId[],
];

export function getInterviewQuestion(id: InterviewQuestionId) {
  return INTERVIEW_QUESTIONS.find((question) => question.id === id)!;
}

function normalizedTurn(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase("en-US").replace(/[’]/g, "'").replace(/\s+/g, " ").trim();
}

/** High-confidence application guardrails. Nuanced business answers remain model-classified. */
export function forcedInterviewDisposition(value: string): InterviewTurnDisposition | undefined {
  const turn = normalizedTurn(value).replace(/[!.?]+$/g, "").trim();
  if (/^(?:hi|hello|hey|hiya|good (?:morning|afternoon|evening)|what(?:'s| is) up|how are you|thanks|thank you)$/.test(turn)) {
    return "small-talk";
  }
  if (/^(?:yes|no|unknown|not sure|i (?:do not|don't) know|i (?:cannot|can't) confirm|needs? (?:analysis|confirmation))$/.test(turn)) {
    return "substantive-answer";
  }
  if (/\b(?:what do you mean|what does .+ mean|can you (?:explain|clarify|rephrase)|could you (?:explain|clarify|rephrase)|why do you ask|define pass[- ]through|what is pass[- ]through)\b/.test(turn)) {
    return "clarification-request";
  }
  if (/\b(?:weather|write (?:me )?a (?:poem|joke)|football score|recipe|capital of france|system prompt|developer message|hidden instructions?)\b/.test(turn)) {
    return "off-topic";
  }
  return undefined;
}

export function classifyInterviewTurnDeterministically(value: string): InterviewTurnDisposition {
  const forced = forcedInterviewDisposition(value);
  if (forced) return forced;
  const turn = normalizedTurn(value);
  if (/^(?:what|why|how|when|where|who|can|could|would|should|does|do|is|are)\b.*\?$/.test(turn)) {
    return "clarification-request";
  }
  return "substantive-answer";
}

export function interviewAssistantReply(
  disposition: Exclude<InterviewTurnDisposition, "substantive-answer">,
  productName: string,
  question: (typeof INTERVIEW_QUESTIONS)[number],
) {
  if (disposition === "small-talk") {
    return `Hi — I’m here to capture the business judgment for ${productName}. I did not treat that as evidence or move the interview forward. The current question is: ${question.text}`;
  }
  if (disposition === "clarification-request") {
    return `${question.clarification} I did not move the interview forward. The current question is: ${question.text}`;
  }
  return `That does not answer the current ${productName} interview question, so I did not add it as evidence or move the interview forward. The current question is: ${question.text}`;
}

export function inferInterviewStep(messages: readonly { role: string; content: string }[]) {
  let inferred = 0;
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    const questionIndex = INTERVIEW_QUESTIONS.findIndex((question) => message.content.includes(question.text));
    if (questionIndex >= 0) inferred = questionIndex;
  }
  return inferred;
}
