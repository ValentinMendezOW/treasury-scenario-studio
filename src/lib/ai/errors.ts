export type AIErrorCode =
  | "AI_CONFIGURATION_ERROR"
  | "AI_INVALID_RESPONSE"
  | "AI_PROVIDER_UNAVAILABLE"
  | "AI_RATE_LIMITED";

export class RecoverableAIError extends Error {
  readonly retryable = true;
  readonly preservesUserWork = true;

  constructor(
    readonly code: AIErrorCode,
    readonly userMessage: string,
    readonly details: readonly string[] = [],
    options?: ErrorOptions,
  ) {
    super(userMessage, options);
    this.name = "RecoverableAIError";
  }
}

