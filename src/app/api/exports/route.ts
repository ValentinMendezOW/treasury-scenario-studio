import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { ScenarioRunOutput } from "@/lib/domain";
import { csvCell, serializeSelectedRunCsv } from "@/lib/selected-run-export";
import { DISCLAIMER, getExportData } from "../state/store";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  type: z.enum(["hypotheses", "run", "audit", "backtests"]),
  format: z.enum(["csv", "json"]).default("json"),
  runId: z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9._-]+$/).optional(),
}).refine((value) => value.type !== "run" || Boolean(value.runId), { message: "runId is required for run exports." });

function rowsForExport(data: unknown) {
  if (Array.isArray(data)) return data as Record<string, unknown>[];
  return [data as Record<string, unknown>];
}

function toCsv(type: "hypotheses" | "run" | "audit" | "backtests", data: unknown) {
  const rows = rowsForExport(data);
  const headers = Array.from(new Set(rows.flatMap((row) => Object.keys(row ?? {}))));
  return [
    ["disclaimer", DISCLAIMER].map(csvCell).join(","),
    ["export_type", type].map(csvCell).join(","),
    "",
    headers.map(csvCell).join(","),
    ...rows.map((row) => headers.map((header) => csvCell(row?.[header])).join(",")),
  ].join("\r\n");
}

export function GET(request: NextRequest) {
  try {
    const query = querySchema.parse(Object.fromEntries(request.nextUrl.searchParams));
    const data = getExportData(query.type, query.runId);
    const timestamp = new Date().toISOString();
    let body: string;
    if (query.format === "csv" && query.type === "run") {
      const output = (data as { output?: ScenarioRunOutput }).output;
      if (!output) throw new Error("Run export artifact is unavailable.");
      body = serializeSelectedRunCsv(output, DISCLAIMER);
    } else if (query.format === "csv") {
      body = toCsv(query.type, data);
    } else {
      body = JSON.stringify({ disclaimer: DISCLAIMER, exportType: query.type, exportedAt: timestamp, data }, null, 2);
    }
    const suffix = query.runId ? `-${query.runId}` : "";
    return new NextResponse(body, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename=treasury-scenario-${query.type}${suffix}.${query.format}`,
        "Content-Type": query.format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid export request.", issues: error.issues }, { status: 400 });
    const message = error instanceof Error ? error.message : "Export failed.";
    return NextResponse.json({ error: message }, { status: message.includes("not found") ? 404 : 400 });
  }
}
