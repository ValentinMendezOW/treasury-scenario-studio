import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readBoundedJson, RequestSecurityError } from "../state/request-security";
import { createBusinessFollowUp, DISCLAIMER } from "../state/store";

export const dynamic = "force-dynamic";

const schema = z.object({
  productId: z.string().trim().min(1).max(120),
  question: z.string().trim().min(1).max(2_000),
  owner: z.string().trim().min(1).max(160),
  actor: z.string().trim().min(1).max(120).default("demo-user"),
}).strict();

export async function POST(request: NextRequest) {
  try {
    const input = schema.parse(await readBoundedJson(request, 16_000));
    return NextResponse.json({ disclaimer: DISCLAIMER, followUp: createBusinessFollowUp(input) }, { status: 201 });
  } catch (error) {
    if (error instanceof RequestSecurityError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid follow-up request.", issues: error.issues }, { status: 400 });
    return NextResponse.json({ error: error instanceof Error ? error.message : "Follow-up request failed." }, { status: 409 });
  }
}
