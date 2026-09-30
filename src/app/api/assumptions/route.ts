import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readBoundedJson, RequestSecurityError } from "../state/request-security";
import { createAssumption, DISCLAIMER, listAssumptions, versionAssumption } from "../state/store";

export const dynamic = "force-dynamic";

const status = z.enum(["draft", "approved", "rejected", "unknown"]);
const sourceType = z.enum(["interview", "document", "historical", "model", "manual", "synthetic"]);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use an ISO date (YYYY-MM-DD).");
const nullableNumber = z.number().finite().nullable();

const createSchema = z.object({
  id: z.string().trim().min(1).max(120).optional(),
  productId: z.string().trim().min(1).max(120),
  assumptionType: z.string().trim().min(1).max(160),
  numericValue: nullableNumber.optional(),
  textValue: z.string().trim().max(4_000).nullable().optional(),
  unit: z.string().trim().max(40).nullable().optional(),
  confidence: z.number().min(0).max(1),
  status: status.default("draft"),
  sourceType,
  sourceReference: z.string().trim().min(1).max(500),
  sourceExcerpt: z.string().trim().max(4_000).nullable().optional(),
  reviewComment: z.string().trim().max(2_000).nullable().optional(),
  actor: z.string().trim().min(1).max(120).default("demo-user"),
  effectiveDate: isoDate,
}).strict().refine((value) => value.numericValue !== undefined || value.textValue !== undefined, {
  message: "Provide a numericValue or textValue.",
});

const changeSchema = z.object({
  id: z.string().trim().min(1).max(160),
  numericValue: nullableNumber.optional(),
  textValue: z.string().trim().max(4_000).nullable().optional(),
  unit: z.string().trim().max(40).nullable().optional(),
  confidence: z.number().min(0).max(1).optional(),
  sourceType: sourceType.optional(),
  sourceReference: z.string().trim().min(1).max(500).optional(),
  sourceExcerpt: z.string().trim().max(4_000).nullable().optional(),
  status: status.optional(),
  reviewComment: z.string().trim().max(2_000).nullable().optional(),
  actor: z.string().trim().min(1).max(120).default("demo-user"),
  reason: z.string().trim().min(1).max(1_000),
  effectiveDate: isoDate.optional(),
}).strict().refine((value) => Object.keys(value).some((key) => !["id", "actor", "reason"].includes(key)), {
  message: "Provide at least one assumption change.",
});

const deleteSchema = z.object({
  id: z.string().trim().min(1).max(160),
  actor: z.string().trim().min(1).max(120).default("demo-user"),
  reason: z.string().trim().min(1).max(1_000),
}).strict();

function failure(error: unknown) {
  if (error instanceof RequestSecurityError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid assumption request.", issues: error.issues }, { status: 400 });
  const message = error instanceof Error ? error.message : "Assumption request failed.";
  return NextResponse.json({ error: message }, { status: message.includes("not found") ? 404 : 409 });
}

export function GET() {
  try {
    return NextResponse.json({ disclaimer: DISCLAIMER, assumptions: listAssumptions() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const input = createSchema.parse(await readBoundedJson(request, 32_000));
    return NextResponse.json({ disclaimer: DISCLAIMER, assumption: createAssumption(input) }, { status: 201 });
  } catch (error) {
    return failure(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const input = changeSchema.parse(await readBoundedJson(request, 32_000));
    return NextResponse.json({ disclaimer: DISCLAIMER, ...versionAssumption(input) });
  } catch (error) {
    return failure(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const input = deleteSchema.parse(await readBoundedJson(request, 8_000));
    return NextResponse.json({
      disclaimer: DISCLAIMER,
      ...versionAssumption({ ...input, status: "rejected", reviewComment: input.reason }),
    });
  } catch (error) {
    return failure(error);
  }
}
