import { ScenarioCopilotRequestSchema } from "@/lib/ai/contracts";
import { answerScenarioCopilot } from "@/lib/ai/services";

import { aiErrorResponse, aiJson, prepareAIRequest, readBoundedJson } from "../_shared";

export async function POST(request: Request) {
  try {
    const provider = prepareAIRequest(request, "copilot");
    const input = ScenarioCopilotRequestSchema.parse(await readBoundedJson(request));
    const result = await answerScenarioCopilot(provider, input);
    return aiJson({ ok: true, ...result });
  } catch (error) {
    return aiErrorResponse(error);
  }
}
