import { z } from "zod";

import { interpretScenario } from "@/lib/ai/services";

import { aiErrorResponse, aiJson, prepareAIRequest, readBoundedJson } from "../_shared";

const requestSchema = z
  .object({
    narrative: z.string().trim().min(1).max(30_000),
    horizonMonths: z.number().int().min(1).max(60).optional(),
    availableRiskFactors: z.unknown().optional(),
  })
  .strict();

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

