import "server-only";

import { z } from "zod";

const ServerEnvironmentSchema = z.object({
  DATABASE_URL: z.string().trim().min(1).default("file:./data/treasury-scenario.db")
    .refine((value) => value === ":memory:" || value.startsWith("file:"), {
      message: "DATABASE_URL must be :memory: or a file: SQLite URL.",
    }),
  DEMO_MODE: z.enum(["true", "false"]).default("true").transform((value) => value === "true"),
  OPENAI_API_KEY: z.string().trim().min(1).optional(),
  OPENAI_MODEL: z.string().trim().min(1).default("gpt-5-mini"),
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(25).default(10),
});

export type ServerEnvironment = z.infer<typeof ServerEnvironmentSchema>;

/** Validate server-only configuration at the point a request or service consumes it. */
export function getServerEnvironment(): ServerEnvironment {
  return ServerEnvironmentSchema.parse({
    DATABASE_URL: process.env.DATABASE_URL,
    DEMO_MODE: process.env.DEMO_MODE,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY?.trim() || undefined,
    OPENAI_MODEL: process.env.OPENAI_MODEL,
    MAX_UPLOAD_MB: process.env.MAX_UPLOAD_MB,
  });
}
