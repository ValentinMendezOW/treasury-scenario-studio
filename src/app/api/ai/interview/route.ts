import { z } from "zod";

import { extractProductInterview } from "@/lib/ai/services";

import { aiErrorResponse, aiJson, prepareAIRequest, readBoundedJson } from "../_shared";

const requestSchema = z
  .object({
    transcript: z.string().trim().min(1).max(30_000),
    productContext: z.string().trim().max(10_000).optional(),
    documents: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(80),
            text: z.string().trim().min(1).max(20_000),
          })
          .strict(),
      )
      .max(5)
      .optional(),
  })
  .strict();

export async function POST(request: Request) {
  try {
    const provider = prepareAIRequest(request, "interview");
    const input = requestSchema.parse(await readBoundedJson(request));
    const result = await extractProductInterview(provider, input);
    return aiJson({ ok: true, ...result });
  } catch (error) {
    return aiErrorResponse(error);
  }
}

