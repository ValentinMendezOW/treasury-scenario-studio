import "server-only";

import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { getServerEnvironment } from "@/lib/server-env";
import * as schema from "./schema";

function databasePath() {
  return getServerEnvironment().DATABASE_URL.replace(/^file:/, "");
}

const globalForDb = globalThis as unknown as { treasuryDb?: ReturnType<typeof drizzle<typeof schema>> };

function createDatabase() {
  const sqlite = new Database(databasePath());
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  return drizzle(sqlite, { schema });
}

export const db = globalForDb.treasuryDb ?? createDatabase();

if (process.env.NODE_ENV !== "production") globalForDb.treasuryDb = db;
