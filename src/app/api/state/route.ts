import { NextResponse } from "next/server";
import { getState } from "./store";

export const dynamic = "force-dynamic";

export function GET() {
  try {
    return NextResponse.json(getState(), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Application state is unavailable. Run the database migration and seed commands." }, { status: 503 });
  }
}
