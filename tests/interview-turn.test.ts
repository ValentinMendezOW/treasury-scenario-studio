import { describe, expect, it } from "vitest";

import {
  classifyInterviewTurnDeterministically,
  forcedInterviewDisposition,
  inferInterviewStep,
  INTERVIEW_QUESTIONS,
  interviewAssistantReply,
} from "@/lib/interview-turn";
import { ProductInterviewExtractionSchema } from "@/lib/ai/contracts";

describe("governed interview turn routing", () => {
  it.each([
    ["Hello", "small-talk"],
    ["What is up", "small-talk"],
    ["What do you mean by pass-through?", "clarification-request"],
    ["Write me a poem", "off-topic"],
    ["I don't know", "substantive-answer"],
    ["Yes", "substantive-answer"],
  ] as const)("routes %s as %s", (turn, expected) => {
    expect(forcedInterviewDisposition(turn)).toBe(expected);
    expect(classifyInterviewTurnDeterministically(turn)).toBe(expected);
  });

  it("keeps application-owned replies on the active question", () => {
    const question = INTERVIEW_QUESTIONS[7];
    const social = interviewAssistantReply("small-talk", "Savings", question);
    const clarification = interviewAssistantReply("clarification-request", "Savings", question);

    expect(social).toContain("did not treat that as evidence");
    expect(social).toContain(question.text);
    expect(clarification).toContain("Pass-through is the share");
    expect(clarification).toContain(question.text);
  });

  it("restores progress from the last governed question rather than user-message count", () => {
    const messages = [
      { role: "user", content: "What is up" },
      { role: "assistant", content: `Hi. The current question is: ${INTERVIEW_QUESTIONS[0].text}` },
      { role: "user", content: "Hello" },
      { role: "assistant", content: `Still here. The current question is: ${INTERVIEW_QUESTIONS[0].text}` },
    ];
    expect(inferInterviewStep(messages)).toBe(0);

    messages.push({ role: "assistant", content: INTERVIEW_QUESTIONS[1].text });
    expect(inferInterviewStep(messages)).toBe(1);
  });

  it("rejects evidence or follow-ups on a non-substantive turn", () => {
    const invalid = {
      turnDisposition: "small-talk",
      productSummary: "No business evidence was supplied.",
      identifiedAssumptions: [],
      missingRequiredFields: ["betaMid"],
      contradictions: [],
      recommendedFollowUps: ["Confirm betaMid."],
      confidence: 1,
      evidenceReferences: [],
    };

    const result = ProductInterviewExtractionSchema.safeParse(invalid);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.message.includes("Non-substantive turns"))).toBe(true);
    }
  });
});
