import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readBoundedJson, RequestSecurityError } from "../state/request-security";
import { createScenarioRun, DISCLAIMER, getRuns } from "../state/store";
import { riskFactors } from "@/lib/seeds";

export const dynamic = "force-dynamic";

const identifier = z.string().trim().min(1).max(120).regex(/^[A-Za-z0-9._-]+$/);
const riskFactorIdentifier = identifier.refine((value) => riskFactors.some((factor) => factor.id === value), "Risk factor is not available in this model.");
const factorPathSchema = z.object({
  riskFactorId: riskFactorIdentifier,
  monthlyValues: z.array(z.number().finite()).min(1).max(60),
  unit: z.string().trim().min(1).max(40),
  sourceSentence: z.string().trim().min(1).max(2_000),
  confidence: z.number().min(0).max(1),
  userConfirmed: z.literal(true),
}).strict();

const scenarioSchema = z.object({
  id: identifier.optional(),
  name: z.string().trim().min(1).max(160),
  narrative: z.string().trim().min(1).max(12_000),
  horizonMonths: z.number().int().min(1).max(60),
  version: z.number().int().positive().optional(),
  factorPaths: z.array(factorPathSchema).min(1).max(30),
}).strict().superRefine((value, context) => {
  const ids = new Set<string>();
  for (const [index, path] of value.factorPaths.entries()) {
    if (ids.has(path.riskFactorId)) context.addIssue({ code: "custom", message: "Risk-factor paths must be unique.", path: ["factorPaths", index, "riskFactorId"] });
    ids.add(path.riskFactorId);
    if (path.monthlyValues.length !== value.horizonMonths) {
      context.addIssue({ code: "custom", message: "Each factor path must cover the full scenario horizon.", path: ["factorPaths", index, "monthlyValues"] });
    }
  }
});

const assumptionConfirmationSchema = z.object({
  productId: identifier,
  assumptionType: z.string().trim().min(1).max(160),
  version: z.number().int().positive(),
}).strict();

const runSchema = z.object({
  scenarioId: identifier.optional(),
  scenario: scenarioSchema.optional(),
  assumptionConfirmations: z.array(assumptionConfirmationSchema).max(100).default([]),
  actor: z.string().trim().min(1).max(120).default("demo-user"),
}).strict().superRefine((value, context) => {
  if (Boolean(value.scenarioId) === Boolean(value.scenario)) context.addIssue({ code: "custom", message: "Provide exactly one of scenarioId or scenario." });
  const keys = value.assumptionConfirmations.map((item) => `${item.productId}:${item.assumptionType}:${item.version}`);
  if (new Set(keys).size !== keys.length) context.addIssue({ code: "custom", message: "Assumption confirmations must be unique.", path: ["assumptionConfirmations"] });
});

function failure(error: unknown) {
  if (error instanceof RequestSecurityError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid scenario run request.", issues: error.issues }, { status: 400 });
  const message = error instanceof Error ? error.message : "Scenario run failed.";
  return NextResponse.json({ error: message }, { status: message.includes("not found") ? 404 : 409 });
}

export function GET(request: NextRequest) {
  try {
    const runId = request.nextUrl.searchParams.get("id") ?? undefined;
    const runs = getRuns(runId);
    if (runId && !runs) return NextResponse.json({ error: "Run not found." }, { status: 404 });
    return NextResponse.json({ disclaimer: DISCLAIMER, [runId ? "run" : "runs"]: runs }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const input = runSchema.parse(await readBoundedJson(request, 256_000));
    const output = createScenarioRun(input);
    return NextResponse.json({ disclaimer: DISCLAIMER, output }, { status: 201 });
  } catch (error) {
    return failure(error);
  }
}
