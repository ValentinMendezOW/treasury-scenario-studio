import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readBoundedJson, RequestSecurityError } from "../state/request-security";
import { appendInterviewMessages, DISCLAIMER } from "../state/store";

export const dynamic = "force-dynamic";

const requestSchema = z.object({
  interviewId: z.string().trim().min(1).max(120),
  productId: z.string().trim().min(1).max(120),
  title: z.string().trim().min(1).max(200),
  messages: z.array(z.object({
    role: z.enum(["assistant", "user"]),
    content: z.string().trim().min(1).max(4_000),
  }).strict()).min(1).max(5),
  completed: z.boolean().default(false),
  actor: z.string().trim().min(1).max(120).default("demo-user"),
}).strict();

export async function POST(request: NextRequest) {
  try {
    const input = requestSchema.parse(await readBoundedJson(request, 32_000));
    return NextResponse.json({ disclaimer: DISCLAIMER, interview: appendInterviewMessages(input) }, { status: 201 });
  } catch (error) {
    if (error instanceof RequestSecurityError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid interview update.", issues: error.issues }, { status: 400 });
    return NextResponse.json({ error: error instanceof Error ? error.message : "Interview update failed." }, { status: 409 });
  }
}
