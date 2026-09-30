import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { products } from "@/db/schema";
import { ENGINE_VERSION } from "@/lib/engine";
import { getServerEnvironment } from "@/lib/server-env";
import { DISCLAIMER } from "../state/store";

export const dynamic = "force-dynamic";

export function GET() {
  try {
    const environment = getServerEnvironment();
    db.get(sql`select 1 as ok`);
    const demoMode = environment.DEMO_MODE;
    const productCount = Number(db.select({ count: sql<number>`count(*)` }).from(products).get()?.count ?? 0);
    const ai = demoMode || !environment.OPENAI_API_KEY ? "mock" : "openai";
    return NextResponse.json({
      status: "ok",
      database: "connected",
      seed: productCount > 0 ? "loaded" : "missing",
      ai,
      uploadParser: "available",
      demoMode,
      productCount,
      aiProvider: ai,
      openAiConfigured: Boolean(environment.OPENAI_API_KEY),
      engineVersion: ENGINE_VERSION,
      disclaimer: DISCLAIMER,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({
      status: "error",
      database: "error",
      seed: "missing",
      ai: "mock",
      uploadParser: "available",
      demoMode: true,
      productCount: 0,
      disclaimer: DISCLAIMER,
    }, { status: 503 });
  }
}
