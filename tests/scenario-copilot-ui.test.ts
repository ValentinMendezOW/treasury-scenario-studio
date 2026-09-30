import { describe, expect, it } from "vitest";
import { parseCopilotPayload } from "@/components/scenario-copilot";

const response = {
  intent: "results",
  headlineCode: "drivers-and-impact",
  answerCode: "result-explanation",
  selectedFactIds: ["result.scenario-nii"],
  citationFactIds: ["result.scenario-nii"],
  nextActions: ["open-outcomes"],
  needsClarification: false,
  humanReviewRequired: true,
  limitation: "synthetic-demonstration",
};

describe("Scenario Copilot client boundary", () => {
  it("unwraps the validated API envelope", () => {
    expect(parseCopilotPayload({ ok: true, data: response })).toEqual(response);
  });

  it("rejects a response that drops the human-review control", () => {
    expect(() => parseCopilotPayload({ data: { ...response, humanReviewRequired: false } })).toThrow(/invalid response/i);
  });

  it("rejects citations and actions that conflict with the governed response", () => {
    expect(() => parseCopilotPayload({ data: { ...response, citationFactIds: ["result.other"] } })).toThrow(/invalid response/i);
    expect(() => parseCopilotPayload({ data: { ...response, nextActions: ["open-capture"] } })).toThrow(/invalid response/i);
  });

  it("rejects clarification responses that retain selected facts", () => {
    expect(() => parseCopilotPayload({
      data: {
        ...response,
        headlineCode: "more-context-needed",
        answerCode: "clarification-needed",
        needsClarification: true,
      },
    })).toThrow(/invalid response/i);
  });
});
