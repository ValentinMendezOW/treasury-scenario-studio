import { z } from "zod";

const boundedText = (label: string, max = 2_000) =>
  z.string().trim().min(1, `${label} is required`).max(max);

const confidence = z.number().finite().min(0).max(1);
const finiteNumber = z.number().finite();
const evidenceReference = boundedText("Evidence reference", 240);
const evidenceExcerpt = boundedText("Evidence excerpt", 600);
const interviewAssumptionField = z.enum([
  "referenceRateId",
  "betaMid",
  "lagMonths",
  "priceSetter",
]);

export const EvidenceReferenceSchema = z
  .object({
    reference: evidenceReference,
    sourceType: z.enum([
      "interview",
      "document",
      "historical",
      "model",
      "manual",
      "synthetic",
    ]),
    excerpt: evidenceExcerpt,
  })
  .strict();

export const ExtractedAssumptionSchema = z
  .object({
    field: interviewAssumptionField,
    proposedValue: z.union([boundedText("Proposed value"), finiteNumber, z.boolean()]),
    unit: boundedText("Assumption unit", 80),
    confidence,
    sourceType: EvidenceReferenceSchema.shape.sourceType,
    sourceReference: evidenceReference,
    sourceExcerpt: evidenceExcerpt,
    rationale: boundedText("Assumption rationale", 800),
    requiresHumanApproval: z.literal(true),
  })
  .strict();

export const ProductInterviewExtractionSchema = z
  .object({
    turnDisposition: z.enum([
      "substantive-answer",
      "clarification-request",
      "small-talk",
      "off-topic",
    ]),
    productSummary: boundedText("Product summary", 2_000),
    identifiedAssumptions: z.array(ExtractedAssumptionSchema).max(3),
    missingRequiredFields: z.array(interviewAssumptionField).max(3),
    contradictions: z
      .array(
        z
          .object({
            description: boundedText("Contradiction", 800),
            fields: z.array(interviewAssumptionField).min(1).max(4),
            evidenceReferences: z.array(evidenceReference).min(2).max(6),
          })
          .strict(),
      )
      .max(2),
    recommendedFollowUps: z.array(boundedText("Follow-up question", 500)).max(2),
    confidence,
    evidenceReferences: z.array(EvidenceReferenceSchema).max(6),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.turnDisposition !== "substantive-answer") {
      const extractionFields = [
        "identifiedAssumptions",
        "missingRequiredFields",
        "contradictions",
        "recommendedFollowUps",
        "evidenceReferences",
      ] as const;
      extractionFields.forEach((field) => {
        if (value[field].length > 0) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: [field],
            message: "Non-substantive turns cannot create evidence, assumptions, gaps, contradictions, or follow-ups",
          });
        }
      });
    }

    const evidence = new Map(value.evidenceReferences.map((item) => [item.reference, item]));

    value.identifiedAssumptions.forEach((assumption, index) => {
      const supportingEvidence = evidence.get(assumption.sourceReference);
      if (!supportingEvidence) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["identifiedAssumptions", index, "sourceReference"],
          message: "Every assumption must reference an item in evidenceReferences",
        });
        return;
      }

      if (supportingEvidence.sourceType !== assumption.sourceType) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["identifiedAssumptions", index, "sourceType"],
          message: "Assumption and supporting evidence source types must match",
        });
      }
    });

    value.contradictions.forEach((contradiction, index) => {
      contradiction.evidenceReferences.forEach((reference, referenceIndex) => {
        if (!evidence.has(reference)) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["contradictions", index, "evidenceReferences", referenceIndex],
            message: "Contradictions may only cite supplied evidence references",
          });
        }
      });
    });
  });

export const FactorPathSchema = z
  .object({
    riskFactorId: boundedText("Risk factor ID", 120),
    unit: boundedText("Risk factor unit", 80),
    baseValue: finiteNumber,
    monthlyValues: z.array(finiteNumber).min(1).max(60),
    sourceSentence: evidenceExcerpt,
    interpretationRationale: boundedText("Interpretation rationale", 800),
    confidence,
    requiresConfirmation: z.boolean(),
  })
  .strict();

const variantPathSchema = z
  .object({
    riskFactorId: boundedText("Risk factor ID", 120),
    monthlyValues: z.array(finiteNumber).min(1).max(60),
  })
  .strict();

export const ScenarioInterpretationSchema = z
  .object({
    scenarioTitle: boundedText("Scenario title", 160),
    conciseSummary: boundedText("Scenario summary", 1_500),
    horizonMonths: z.number().int().min(1).max(60),
    factorPaths: z.array(FactorPathSchema).min(1).max(50),
    ambiguities: z
      .array(
        z
          .object({
            description: boundedText("Ambiguity", 600),
            material: z.boolean(),
            affectedRiskFactorIds: z.array(boundedText("Risk factor ID", 120)).min(1).max(20),
          })
          .strict(),
      )
      .max(30),
    clarificationQuestions: z.array(boundedText("Clarification question", 500)).max(20),
    variants: z
      .array(
        z
          .object({
            id: boundedText("Variant ID", 80),
            name: boundedText("Variant name", 120),
            description: boundedText("Variant description", 600),
            factorPathOverrides: z.array(variantPathSchema).max(50),
          })
          .strict(),
      )
      .max(6),
    excludedNarrativeItems: z
      .array(
        z
          .object({
            text: evidenceExcerpt,
            reason: boundedText("Exclusion reason", 500),
          })
          .strict(),
      )
      .max(30),
    overallConfidence: confidence,
  })
  .strict()
  .superRefine((value, context) => {
    value.factorPaths.forEach((path, index) => {
      if (path.monthlyValues.length !== value.horizonMonths) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["factorPaths", index, "monthlyValues"],
          message: "Factor paths must contain exactly horizonMonths values",
        });
      }
    });

    value.variants.forEach((variant, variantIndex) => {
      variant.factorPathOverrides.forEach((path, pathIndex) => {
        if (path.monthlyValues.length !== value.horizonMonths) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["variants", variantIndex, "factorPathOverrides", pathIndex, "monthlyValues"],
            message: "Variant paths must contain exactly horizonMonths values",
          });
        }
      });
    });

    const materialFactors = new Set(
      value.ambiguities
        .filter((ambiguity) => ambiguity.material)
        .flatMap((ambiguity) => ambiguity.affectedRiskFactorIds),
    );
    value.factorPaths.forEach((path, index) => {
      if (materialFactors.has(path.riskFactorId) && !path.requiresConfirmation) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["factorPaths", index, "requiresConfirmation"],
          message: "Paths affected by a material ambiguity must require confirmation",
        });
      }
    });

    if (value.ambiguities.some((item) => item.material) && value.clarificationQuestions.length === 0) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["clarificationQuestions"],
        message: "A material ambiguity requires at least one clarification question",
      });
    }
  });

const adjustmentValue = z.union([
  finiteNumber,
  boundedText("Adjustment value", 240),
  z
    .object({
      minimum: finiteNumber,
      maximum: finiteNumber,
    })
    .strict()
    .refine((range) => range.minimum <= range.maximum, "Adjustment range is inverted"),
]);

export const CalibrationReviewSchema = z
  .object({
    performanceSummary: boundedText("Performance summary", 2_000),
    materialExceptions: z
      .array(
        z
          .object({
            metric: boundedText("Exception metric", 120),
            observedValue: finiteNumber,
            threshold: finiteNumber,
            explanation: boundedText("Exception explanation", 800),
            affectedHistoricalPeriod: boundedText("Affected historical period", 120),
          })
          .strict(),
      )
      .max(50),
    proposedAdjustments: z
      .array(
        z
          .object({
            parameter: boundedText("Parameter", 160),
            currentValue: adjustmentValue,
            suggestedValue: adjustmentValue,
            reason: boundedText("Adjustment reason", 800),
            affectedHistoricalPeriod: boundedText("Affected historical period", 120),
            expectedEffect: boundedText("Expected effect", 800),
            requiresHumanApproval: z.literal(true),
          })
          .strict(),
      )
      .max(50),
    businessQuestions: z.array(boundedText("Business question", 500)).max(30),
    dataQualityFlags: z
      .array(
        z
          .object({
            field: boundedText("Data-quality field", 160),
            issue: boundedText("Data-quality issue", 600),
            affectedHistoricalPeriod: boundedText("Affected historical period", 120),
          })
          .strict(),
      )
      .max(50),
    confidence,
  })
  .strict();

export const ExecutiveNarrativeSchema = z
  .object({
    headline: z.enum(["traceable-earnings-effect", "decision-review"]),
    selectedFactIds: z.array(boundedText("Calculated fact ID", 120)).min(2).max(6),
    interpretation: z.enum(["leading-adverse-product", "no-adverse-product"]),
    chartReferences: z.array(z.enum([
      "Monthly baseline vs scenario NII",
      "Product-contribution waterfall",
      "Product-by-factor NII heatmap",
      "Price / volume / interaction bridge",
      "Balance migration",
      "Assumption tornado",
    ])).min(1).max(4),
    limitation: z.literal("synthetic-domain-validation"),
  })
  .strict();

const copilotFactId = boundedText("Copilot fact ID", 80).regex(
  /^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/,
  "Copilot fact IDs may contain only letters, numbers, dots, colons, underscores, and hyphens",
);

export const ScenarioCopilotPageSchema = z.enum([
  "/",
  "/capture",
  "/hypotheses",
  "/scenarios",
  "/outcomes",
  "/backtest",
  "/brief",
  "/setup",
]);

export const ScenarioCopilotFactSchema = z
  .object({
    id: copilotFactId,
    kind: z.enum([
      "assumption",
      "scenario",
      "result",
      "methodology",
      "traceability",
      "status",
    ]),
    label: boundedText("Copilot fact label", 100),
    statement: boundedText("Copilot fact statement", 360),
    source: boundedText("Copilot fact source", 120),
    href: ScenarioCopilotPageSchema.optional(),
  })
  .strict();

export const ScenarioCopilotRequestSchema = z
  .object({
    message: boundedText("Copilot message", 1_200),
    page: ScenarioCopilotPageSchema,
    history: z
      .array(
        z
          .object({
            role: z.enum(["user", "assistant"]),
            content: boundedText("Copilot history message", 600),
          })
          .strict(),
      )
      .max(6)
      .default([]),
    facts: z.array(ScenarioCopilotFactSchema).max(32).default([]),
  })
  .strict()
  .superRefine((value, context) => {
    const factIds = value.facts.map((fact) => fact.id);
    if (new Set(factIds).size !== factIds.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["facts"],
        message: "Copilot fact IDs must be unique",
      });
    }
  });

export const ScenarioCopilotNextActionSchema = z.enum([
  "open-capture",
  "open-hypotheses",
  "open-scenarios",
  "open-outcomes",
  "open-backtest",
  "open-brief",
]);

export const ScenarioCopilotResponseSchema = z
  .object({
    intent: z.enum([
      "assumptions",
      "scenario",
      "results",
      "methodology",
      "traceability",
      "navigation",
      "out-of-scope",
    ]),
    headlineCode: z.enum([
      "page-context",
      "assumptions-to-review",
      "scenario-ready",
      "drivers-and-impact",
      "methodology-and-controls",
      "evidence-trace",
      "next-best-action",
      "more-context-needed",
      "outside-prototype-scope",
    ]),
    answerCode: z.enum([
      "context-summary",
      "assumption-review",
      "scenario-review",
      "result-explanation",
      "methodology-explanation",
      "traceability-explanation",
      "navigation-guidance",
      "clarification-needed",
      "out-of-scope",
    ]),
    selectedFactIds: z.array(copilotFactId).max(4),
    citationFactIds: z.array(copilotFactId).max(4),
    nextActions: z.array(ScenarioCopilotNextActionSchema).max(3),
    needsClarification: z.boolean(),
    humanReviewRequired: z.literal(true),
    limitation: z.literal("synthetic-demonstration"),
  })
  .strict()
  .superRefine((value, context) => {
    if (new Set(value.selectedFactIds).size !== value.selectedFactIds.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["selectedFactIds"],
        message: "Selected fact IDs must be unique",
      });
    }
    if (new Set(value.citationFactIds).size !== value.citationFactIds.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["citationFactIds"],
        message: "Citation fact IDs must be unique",
      });
    }
    const selected = new Set(value.selectedFactIds);
    value.citationFactIds.forEach((id, index) => {
      if (!selected.has(id)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["citationFactIds", index],
          message: "Citation fact IDs must also be selected fact IDs",
        });
      }
    });
    if (new Set(value.nextActions).size !== value.nextActions.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["nextActions"],
        message: "Next actions must be unique",
      });
    }
    if (value.needsClarification !== (value.answerCode === "clarification-needed")) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["needsClarification"],
        message: "needsClarification must match the clarification answer code",
      });
    }
    if ((value.intent === "out-of-scope") !== (value.answerCode === "out-of-scope")) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["answerCode"],
        message: "Out-of-scope intent and answer code must match",
      });
    }

    if (value.answerCode === "clarification-needed") {
      if (value.headlineCode !== "more-context-needed") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["headlineCode"],
          message: "Clarification responses must use the more-context headline",
        });
      }
      if (value.selectedFactIds.length || value.citationFactIds.length) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["selectedFactIds"],
          message: "Clarification responses may not select facts or citations",
        });
      }
    } else if (value.intent === "out-of-scope") {
      if (value.headlineCode !== "outside-prototype-scope") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["headlineCode"],
          message: "Out-of-scope responses must use the outside-scope headline",
        });
      }
      if (value.selectedFactIds.length || value.citationFactIds.length || value.nextActions.length) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["selectedFactIds"],
          message: "Out-of-scope responses may not select facts, citations, or actions",
        });
      }
    } else {
      const expected = {
        assumptions: ["assumptions-to-review", "assumption-review"],
        scenario: ["scenario-ready", "scenario-review"],
        results: ["drivers-and-impact", "result-explanation"],
        methodology: ["methodology-and-controls", "methodology-explanation"],
        traceability: ["evidence-trace", "traceability-explanation"],
        navigation: ["next-best-action", "navigation-guidance"],
      }[value.intent];
      const genericSummary = value.headlineCode === "page-context"
        && value.answerCode === "context-summary";
      if (!genericSummary && (value.headlineCode !== expected[0] || value.answerCode !== expected[1])) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["answerCode"],
          message: "Headline and answer codes must be consistent with the selected intent",
        });
      }
    }

    const permittedActions = value.intent === "navigation"
      ? ScenarioCopilotNextActionSchema.options
      : {
          assumptions: ["open-capture", "open-hypotheses"],
          scenario: ["open-scenarios"],
          results: ["open-outcomes", "open-backtest"],
          methodology: ["open-brief"],
          traceability: ["open-hypotheses", "open-brief"],
          "out-of-scope": [],
        }[value.intent];
    value.nextActions.forEach((action, index) => {
      if (!(permittedActions as readonly string[]).includes(action)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["nextActions", index],
          message: "Next action is inconsistent with the selected intent",
        });
      }
    });
  });

export type EvidenceReference = z.infer<typeof EvidenceReferenceSchema>;
export type ProductInterviewExtraction = z.infer<typeof ProductInterviewExtractionSchema>;
export type ScenarioInterpretation = z.infer<typeof ScenarioInterpretationSchema>;
export type CalibrationReview = z.infer<typeof CalibrationReviewSchema>;
export type ExecutiveNarrative = z.infer<typeof ExecutiveNarrativeSchema>;
export type ScenarioCopilotFact = z.infer<typeof ScenarioCopilotFactSchema>;
export type ScenarioCopilotRequest = z.infer<typeof ScenarioCopilotRequestSchema>;
export type ScenarioCopilotResponse = z.infer<typeof ScenarioCopilotResponseSchema>;

export const AIContractSchemas = {
  productInterview: ProductInterviewExtractionSchema,
  scenarioInterpretation: ScenarioInterpretationSchema,
  calibrationReview: CalibrationReviewSchema,
  executiveNarrative: ExecutiveNarrativeSchema,
  scenarioCopilot: ScenarioCopilotResponseSchema,
} as const;
