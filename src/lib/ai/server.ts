import "server-only";

import { MockAIProvider } from "./mock-provider";
import { OpenAIProvider } from "./openai-provider";
import type { AIProvider } from "./provider";
import { getServerEnvironment } from "@/lib/server-env";

export function createConfiguredAIProvider(): AIProvider {
  const environment = getServerEnvironment();
  if (environment.DEMO_MODE || !environment.OPENAI_API_KEY) return new MockAIProvider();
  return new OpenAIProvider({ apiKey: environment.OPENAI_API_KEY, model: environment.OPENAI_MODEL });
}

export function getAIProviderStatus() {
  const environment = getServerEnvironment();
  const configured = Boolean(environment.OPENAI_API_KEY);
  const mock = environment.DEMO_MODE || !configured;
  return {
    configured,
    mode: mock ? ("mock" as const) : ("openai" as const),
    label: mock ? "Deterministic demo" : "OpenAI configured",
  };
}

export { OpenAIProvider } from "./openai-provider";
export { aiRequestThrottle, LocalRequestThrottle } from "./throttle";
