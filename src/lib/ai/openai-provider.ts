import "server-only";

import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";

import { getServerEnvironment } from "@/lib/server-env";
import { RecoverableAIError } from "./errors";
import type { AIProvider, AIProviderRequest, AIProviderResponse } from "./provider";

export type OpenAIProviderOptions = {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  /** Test seam; production callers should let the provider create its server-only client. */
  client?: OpenAI;
};

export class OpenAIProvider implements AIProvider {
  readonly name = "openai";
  readonly mode = "live" as const;
  private readonly client: OpenAI;
  private readonly model: string;

  constructor(options: OpenAIProviderOptions = {}) {
    const environment = getServerEnvironment();
    const apiKey = options.apiKey?.trim() || environment.OPENAI_API_KEY;
    if (!apiKey && !options.client) {
      throw new RecoverableAIError(
        "AI_CONFIGURATION_ERROR",
        "Live AI is not configured. Continue in deterministic demo mode or add OPENAI_API_KEY to .env.local.",
      );
    }

    this.model = options.model?.trim() || environment.OPENAI_MODEL;
    this.client = options.client ?? new OpenAI({
      apiKey: apiKey!,
      maxRetries: 0,
      timeout: Math.max(1_000, options.timeoutMs ?? 30_000),
    });
  }

  async complete(request: AIProviderRequest): Promise<AIProviderResponse> {
    try {
      const useMinimalReasoning = this.model === "gpt-5" || this.model.startsWith("gpt-5-");
      // Keep Structured Outputs at the API boundary, but validate the raw JSON in
      // callStructuredAI so contract/grounding failures receive its one repair attempt.
      const completion = await this.client.chat.completions.create({
        model: this.model,
        messages: [
          { role: "system", content: request.systemPrompt },
          { role: "user", content: request.userPrompt },
        ],
        response_format: zodResponseFormat(request.schema, request.schemaName),
        ...(useMinimalReasoning ? { reasoning_effort: "minimal" as const } : {}),
      });
      const message = completion.choices[0]?.message;
      if (message?.refusal) {
        throw new Error("OpenAI refused the structured-output request");
      }
      const content = message?.content;
      if (content === null || content === undefined) {
        throw new Error("OpenAI returned an empty response");
      }

      const response: AIProviderResponse = { content, model: completion.model };
      if (completion._request_id) response.requestId = completion._request_id;
      if (completion.usage) {
        response.usage = {
          inputTokens: completion.usage.prompt_tokens,
          outputTokens: completion.usage.completion_tokens,
          totalTokens: completion.usage.total_tokens,
        };
      }
      return response;
    } catch (error) {
      if (error instanceof OpenAI.RateLimitError) {
        throw new RecoverableAIError(
          "AI_RATE_LIMITED",
          "The AI service is temporarily rate-limited. Your work is preserved; wait a moment and try again.",
        );
      }
      if (error instanceof OpenAI.AuthenticationError || error instanceof OpenAI.PermissionDeniedError) {
        throw new RecoverableAIError(
          "AI_CONFIGURATION_ERROR",
          "Live AI could not authenticate or access the configured model. Your work is preserved; check the API configuration or use deterministic demo mode.",
        );
      }
      if (error instanceof OpenAI.APIConnectionTimeoutError) {
        throw new RecoverableAIError(
          "AI_PROVIDER_UNAVAILABLE",
          "The AI service took too long to respond. Your work is preserved; try again or use deterministic demo mode.",
        );
      }
      throw new RecoverableAIError(
        "AI_PROVIDER_UNAVAILABLE",
        "The AI service could not complete this request. Your work is preserved; try again or use deterministic demo mode.",
      );
    }
  }
}
