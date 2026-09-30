import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { products, riskFactors } from "@/lib/seeds";
import { readBoundedJson, RequestSecurityError } from "../state/request-security";
import { DISCLAIMER, saveScenarioDraft } from "../state/store";

export const dynamic = "force-dynamic";

const identifier = z.string().trim().min(1).max(120).regex(/^[A-Za-z0-9._-]+$/);
const factorPath = z.object({
  riskFactorId: identifier.refine((id) => riskFactors.some((factor) => factor.id === id), "Unknown risk factor."),
  monthlyValues: z.array(z.number().finite()).min(1).max(60),
  unit: z.string().trim().min(1).max(40),
  sourceSentence: z.string().trim().min(1).max(2_000),
  confidence: z.number().min(0).max(1),
  userConfirmed: z.boolean(),
}).strict();

const schema = z.object({
  id: identifier.optional(),
  name: z.string().trim().min(1).max(160),
  narrative: z.string().trim().min(1).max(12_000),
  horizonMonths: z.number().int().min(1).max(60),
  version: z.number().int().positive().optional(),
  factorPaths: z.array(factorPath).max(products.length * riskFactors.length),
  actor: z.string().trim().min(1).max(120).default("demo-user"),
}).strict().superRefine((value, context) => {
  for (const [index, path] of value.factorPaths.entries()) {
    if (path.monthlyValues.length !== value.horizonMonths) context.addIssue({ code: "custom", path: ["factorPaths", index, "monthlyValues"], message: "Draft paths must cover the selected horizon." });
  }
});

export async function POST(request: NextRequest) {
  try {
    const input = schema.parse(await readBoundedJson(request, 256_000));
    return NextResponse.json({ disclaimer: DISCLAIMER, scenario: saveScenarioDraft(input) }, { status: 201 });
  } catch (error) {
    if (error instanceof RequestSecurityError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid scenario draft.", issues: error.issues }, { status: 400 });
    return NextResponse.json({ error: error instanceof Error ? error.message : "Scenario draft could not be saved." }, { status: 409 });
  }
}
