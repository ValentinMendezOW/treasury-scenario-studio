import "server-only";

import type { NextRequest } from "next/server";

export class RequestSecurityError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "RequestSecurityError";
  }
}

function firstHeaderValue(value: string | null) {
  return value?.split(",", 1)[0]?.trim() || null;
}

export function assertSameOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) {
    if (process.env.NODE_ENV === "test") return;
    throw new RequestSecurityError("An Origin header is required for mutation requests.", 403);
  }
  const host = firstHeaderValue(request.headers.get("x-forwarded-host")) ?? request.headers.get("host");
  const protocol = firstHeaderValue(request.headers.get("x-forwarded-proto")) ?? request.nextUrl.protocol.replace(":", "");
  if (!host) throw new RequestSecurityError("The request Host header is missing.", 403);
  try {
    const supplied = new URL(origin);
    const expected = new URL(`${protocol}://${host}`);
    const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
    const exactMatch = supplied.host === expected.host && supplied.protocol === expected.protocol;
    const equivalentLoopback = loopback.has(supplied.hostname) && loopback.has(expected.hostname)
      && supplied.protocol === expected.protocol && supplied.port === expected.port;
    if (!exactMatch && !equivalentLoopback) {
      throw new RequestSecurityError("Cross-origin mutation requests are not allowed.", 403);
    }
  } catch (error) {
    if (error instanceof RequestSecurityError) throw error;
    throw new RequestSecurityError("The request Origin header is invalid.", 403);
  }
}

export async function readBoundedJson(request: NextRequest, maximumBytes: number) {
  assertSameOrigin(request);
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) {
    throw new RequestSecurityError("Request body is too large.", 413);
  }
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > maximumBytes) {
    throw new RequestSecurityError("Request body is too large.", 413);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new RequestSecurityError("Request body must be valid JSON.", 400);
  }
}
