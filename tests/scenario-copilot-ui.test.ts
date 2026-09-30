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
});
