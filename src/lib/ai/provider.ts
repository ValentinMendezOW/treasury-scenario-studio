import type { ZodType } from "zod";

export type AIServiceName =
  | "product-interview"
  | "scenario-translation"
  | "calibration-review"
  | "executive-narrative"
  | "scenario-copilot";

export type AIProviderRequest = {
  service: AIServiceName;
  schemaName: string;
  schema: ZodType<unknown>;
  systemPrompt: string;
  userPrompt: string;
  attempt: 1 | 2;
};

export type AIProviderResponse = {
  content: unknown;
  model?: string;
  requestId?: string;
  usage?: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
};

export interface AIProvider {
  readonly name: string;
  readonly mode: "mock" | "live";
  complete(request: AIProviderRequest): Promise<AIProviderResponse>;
}
