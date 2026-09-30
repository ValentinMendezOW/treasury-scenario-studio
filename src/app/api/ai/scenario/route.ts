import { z } from "zod";

import { interpretScenario } from "@/lib/ai/services";

import { aiErrorResponse, aiJson, prepareAIRequest, readBoundedJson } from "../_shared";

const riskFactorIdSchema = z.string().trim().min(1).max(80).regex(
  /^[a-z0-9][a-z0-9-]*$/,
  "Risk-factor IDs may contain only lowercase letters, numbers, and hyphens",
);

const requestSchema = z
  .object({
    narrative: z.string().trim().min(1).max(30_000),
    horizonMonths: z.number().int().min(1).max(60).optional(),
    availableRiskFactors: z
      .array(z.object({ id: riskFactorIdSchema }).passthrough())
      .min(1)
      .max(24)
      .optional(),
  })
  .strict()
  .superRefine((value, context) => {
    const ids = value.availableRiskFactors?.map((factor) => factor.id) ?? [];
    if (new Set(ids).size !== ids.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["availableRiskFactors"],
        message: "Risk-factor IDs must be unique",
      });
    }
  });

export async function POST(request: Request) {
  try {
    const provider = prepareAIRequest(request, "scenario");
    const input = requestSchema.parse(await readBoundedJson(request));
    const result = await interpretScenario(provider, input);
    return aiJson({ ok: true, ...result });
  } catch (error) {
    return aiErrorResponse(error);
  }
}
