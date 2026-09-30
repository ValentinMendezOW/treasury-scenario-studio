import { z } from "zod";

import { reviewCalibration } from "@/lib/ai/services";

import { aiErrorResponse, aiJson, prepareAIRequest, readBoundedJson } from "../_shared";

const requestSchema = z
  .object({
    deterministicMetrics: z.unknown(),
    currentAssumptions: z.unknown(),
    historicalContext: z.string().trim().max(20_000).optional(),
  })
  .strict();

export async function POST(request: Request) {
  try {
    const provider = prepareAIRequest(request, "calibration");
    const input = requestSchema.parse(await readBoundedJson(request));
    const result = await reviewCalibration(provider, input);
    return aiJson({ ok: true, ...result });
  } catch (error) {
    return aiErrorResponse(error);
  }
}

