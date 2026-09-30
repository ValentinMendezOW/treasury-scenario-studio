import { describe, expect, it, vi } from "vitest";
import OpenAI from "openai";
import { z } from "zod";

vi.mock("server-only", () => ({}));

import { OpenAIProvider } from "@/lib/ai/openai-provider";
import type { AIProviderRequest } from "@/lib/ai/provider";

const request: AIProviderRequest = {
  service: "product-interview",
  schemaName: "TestResponse",
  schema: z.object({ value: z.string() }),
  systemPrompt: "Return structured output.",
  userPrompt: "Test input.",
  attempt: 1,
};

describe("OpenAI provider errors", () => {
  it.each([
    [new OpenAI.RateLimitError(429, { message: "secret provider detail" }, undefined, new Headers()), "AI_RATE_LIMITED", "rate-limited"],
    [new OpenAI.AuthenticationError(401, { message: "secret provider detail" }, undefined, new Headers()), "AI_CONFIGURATION_ERROR", "API configuration"],
    [new OpenAI.PermissionDeniedError(403, { message: "secret provider detail" }, undefined, new Headers()), "AI_CONFIGURATION_ERROR", "API configuration"],
    [new OpenAI.APIConnectionTimeoutError({ message: "secret provider detail" }), "AI_PROVIDER_UNAVAILABLE", "too long"],
  ] as const)("sanitizes and classifies %s", async (sdkError, code, messageFragment) => {
    const create = vi.fn().mockRejectedValue(sdkError);
    const client = { chat: { completions: { create } } } as unknown as OpenAI;
    const provider = new OpenAIProvider({ client, model: "gpt-test" });

    let caught: unknown;
    try {
      await provider.complete(request);
    } catch (error) {
      caught = error;
    }

    expect(caught).toMatchObject({ code, userMessage: expect.stringContaining(messageFragment) });
    expect(String(caught)).not.toContain("secret provider detail");
  });
});
