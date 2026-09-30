import { aiJson } from "../_shared";
import { getAIProviderStatus } from "@/lib/ai/server";

export function GET() {
  return aiJson({ ok: true, ...getAIProviderStatus() });
}

