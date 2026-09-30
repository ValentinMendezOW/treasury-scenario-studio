import { describe, expect, it } from "vitest";
import { factorPathProvenance } from "../src/lib/scenario-provenance";

describe("factor-path edit provenance", () => {
  it("preserves an unedited historical source and confidence verbatim", () => {
    expect(factorPathProvenance("Persisted historical source.", 0.73)).toEqual({
      sourceSentence: "Persisted historical source.",
      confidence: 0.73,
    });
  });

  it("records the editor and time while retaining the original inference", () => {
    expect(factorPathProvenance("Policy rates fall over six months.", 0.72, {
      actor: "demo-operator",
      editedAt: "2026-09-26T12:34:56.000Z",
    })).toEqual({
      sourceSentence: "Manual override by demo-operator at 2026-09-26T12:34:56.000Z. Original inference: Policy rates fall over six months.",
      confidence: 1,
    });
  });

  it("does not nest old manual wrappers when a restored path is edited again", () => {
    const restored = "Manual override by prior-reviewer at 2026-09-25T10:00:00.000Z. Original inference: Competition rises.";
    expect(factorPathProvenance(restored, 1, {
      actor: "demo-operator",
      editedAt: "2026-09-26T12:34:56.000Z",
    }).sourceSentence).toBe(
      "Manual override by demo-operator at 2026-09-26T12:34:56.000Z. Original inference: Competition rises.",
    );
  });
});
