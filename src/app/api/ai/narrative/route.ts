import { z } from "zod";

import { generateExecutiveNarrative } from "@/lib/ai/services";

import { aiErrorResponse, aiJson, prepareAIRequest, readBoundedJson } from "../_shared";

const requestSchema = z.object({
  calculatedFacts: z.array(z.object({
    id: z.string().trim().min(1).max(120).regex(/^[a-z0-9-]+$/),
    statement: z.string().trim().min(1).max(500),
  }).strict()).min(2).max(12),
  scenarioName: z.string().trim().min(1).max(200),
  largestAdverseProduct: z.string().trim().min(1).max(200),
  limitationContext: z.string().trim().min(1).max(1_000),
}).strict();

export async function POST(request: Request) {
  try {
    const provider = prepareAIRequest(request, "narrative");
    const input = requestSchema.parse(await readBoundedJson(request));
    const result = await generateExecutiveNarrative(provider, input);
    return aiJson({ ok: true, ...result });
  } catch (error) {
    return aiErrorResponse(error);
  }
}
