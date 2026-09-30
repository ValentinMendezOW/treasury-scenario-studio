import { NextResponse } from "next/server";
import { ZodError } from "zod";

import { RecoverableAIError } from "@/lib/ai/errors";
import { createConfiguredAIProvider } from "@/lib/ai/server";
import { aiRequestThrottle } from "@/lib/ai/throttle";
import { DocumentParseError } from "@/lib/documents/errors";
import { DocumentValidationError } from "@/lib/documents/validation";

const MAX_REQUEST_BYTES = 100_000;

export class SafeRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "SafeRequestError";
  }
}

function firstHeaderValue(value: string | null) {
  return value?.split(",", 1)[0]?.trim() || null;
}

export function assertSameOrigin(request: Request) {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site") {
    throw new SafeRequestError(403, "Cross-site AI requests are not allowed.");
  }

  const origin = request.headers.get("origin");
  if (!origin) {
    throw new SafeRequestError(403, "An Origin header is required for AI requests.");
  }

  let supplied: URL;
  try {
    supplied = new URL(origin);
  } catch {
    throw new SafeRequestError(403, "The request origin is invalid.");
  }
  const requestUrl = new URL(request.url);
  const host = firstHeaderValue(request.headers.get("x-forwarded-host"))
    ?? request.headers.get("host")
    ?? requestUrl.host;
  const protocol = firstHeaderValue(request.headers.get("x-forwarded-proto"))
    ?? requestUrl.protocol.replace(":", "");
  let expected: URL;
  try {
    expected = new URL(`${protocol}://${host}`);
  } catch {
    throw new SafeRequestError(403, "The request origin is not allowed.");
  }
  const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
  const exactMatch = supplied.origin === expected.origin;
  const equivalentLoopback = loopback.has(supplied.hostname) && loopback.has(expected.hostname)
    && supplied.protocol === expected.protocol && supplied.port === expected.port;
  if (!exactMatch && !equivalentLoopback) {
    throw new SafeRequestError(403, "The request origin is not allowed.");
  }
}

export async function readBoundedJson(request: Request) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new SafeRequestError(415, "The request content type must be application/json.");
  }
  const declaredSize = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredSize) && declaredSize > MAX_REQUEST_BYTES) {
    throw new SafeRequestError(413, "The AI request is too large.");
  }

  const body = await request.text();
  if (new TextEncoder().encode(body).byteLength > MAX_REQUEST_BYTES) {
    throw new SafeRequestError(413, "The AI request is too large.");
  }
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new SafeRequestError(400, "The request body must be valid JSON.");
  }
}

export function enforceRequestBoundary(request: Request, service: string) {
  assertSameOrigin(request);
  aiRequestThrottle.check(`${service}:local-demo`);
}

export function prepareAIRequest(request: Request, service: string) {
  enforceRequestBoundary(request, service);
  return createConfiguredAIProvider();
}

export function aiJson(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function errorPayload(
  code: string,
  message: string,
  details: Record<string, unknown> = {},
) {
  return {
    ok: false as const,
    code,
    message,
    error: { code, message },
    ...details,
  };
}

export function aiErrorResponse(error: unknown) {
  if (error instanceof ZodError) {
    return aiJson(
      errorPayload("INVALID_REQUEST", "Review the highlighted AI request fields.", {
        issues: error.issues.slice(0, 20).map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      }),
      400,
    );
  }
  if (error instanceof SafeRequestError) {
    return aiJson(errorPayload("INVALID_REQUEST", error.message), error.status);
  }
  if (error instanceof DocumentValidationError) {
    return aiJson(errorPayload(error.code, error.message), 400);
  }
  if (error instanceof DocumentParseError) {
    return aiJson(errorPayload("DOCUMENT_PARSE_FAILED", error.message), 422);
  }
  if (error instanceof RecoverableAIError) {
    const status =
      error.code === "AI_RATE_LIMITED"
        ? 429
        : error.code === "AI_INVALID_RESPONSE"
          ? 422
          : 503;
    return aiJson(
      errorPayload(error.code, error.userMessage, {
        retryable: error.retryable,
        preservesUserWork: error.preservesUserWork,
      }),
      status,
    );
  }

  return aiJson(
    errorPayload(
      "AI_PROVIDER_UNAVAILABLE",
      "The AI request could not be completed. Your work is preserved.",
      {
      retryable: true,
      preservesUserWork: true,
      },
    ),
    503,
  );
}
