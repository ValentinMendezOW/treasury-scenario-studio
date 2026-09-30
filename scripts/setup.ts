import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

const ENV_FILE = ".env.local";
const GITIGNORE_FILE = ".gitignore";

interface Field {
  name: string;
  label: string;
  defaultValue: string;
  secret?: boolean;
  validate?: (value: string) => string | null;
}

const fields: Field[] = [
  { name: "OPENAI_API_KEY", label: "OpenAI API key (optional; type clear to remove)", defaultValue: "", secret: true },
  { name: "OPENAI_MODEL", label: "OpenAI model", defaultValue: "gpt-5-mini" },
  {
    name: "DATABASE_URL",
    label: "Local SQLite database URL",
    defaultValue: "file:./data/treasury-scenario.db",
    validate: (value) => value.startsWith("file:") ? null : "Use a local SQLite URL beginning with file:.",
  },
  { name: "NEXT_PUBLIC_APP_NAME", label: "Application display name", defaultValue: "Treasury Scenario Studio" },
  {
    name: "DEMO_MODE",
    label: "Offline demo mode (true/false)",
    defaultValue: "true",
    validate: (value) => value === "true" || value === "false" ? null : "Enter true or false.",
  },
  { name: "DEPLOYMENT_DATABASE_URL", label: "Optional deployment database URL (type clear to remove)", defaultValue: "", secret: true },
];

function parseEnvironment(content: string) {
  const values = new Map<string, string>();
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
    if (!match) continue;
    let value = match[2] ?? "";
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    values.set(match[1]!, value);
  }
  return values;
}

function serialize(value: string) {
  return /[\s#"']/.test(value) ? JSON.stringify(value) : value;
}

function mergeEnvironment(content: string, replacements: Map<string, string>) {
  const remaining = new Map(replacements);
  const lines = content ? content.split(/\r?\n/) : [];
  const merged = lines.map((line) => {
    const match = line.match(/^([A-Z][A-Z0-9_]*)=/);
    if (!match || !remaining.has(match[1]!)) return line;
    const name = match[1]!;
    const value = remaining.get(name)!;
    remaining.delete(name);
    return `${name}=${serialize(value)}`;
  });
  if (merged.length > 0 && merged.at(-1) !== "") merged.push("");
  for (const [name, value] of remaining) merged.push(`${name}=${serialize(value)}`);
  return `${merged.join("\n").replace(/\n+$/, "")}\n`;
}

async function askVisible(question: string) {
  const readline = createInterface({ input: stdin, output: stdout });
  try {
    return (await readline.question(question)).trim();
  } finally {
    readline.close();
  }
}

async function askMasked(question: string) {
  if (!stdin.isTTY || typeof stdin.setRawMode !== "function") {
    const readline = createInterface({ input: stdin, output: undefined, terminal: false });
    stdout.write(question);
    try {
      return (await readline.question("")).trim();
    } finally {
      readline.close();
    }
  }

  stdout.write(question);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return await new Promise<string>((resolve, reject) => {
    let value = "";
    const finish = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write("\n");
    };
    const onData = (key: string) => {
      if (key === "\u0003") {
        finish();
        reject(new Error("Setup cancelled."));
      } else if (key === "\r" || key === "\n") {
        finish();
        resolve(value.trim());
      } else if (key === "\u007f" || key === "\b") {
        if (value.length > 0) {
          value = value.slice(0, -1);
          stdout.write("\b \b");
        }
      } else if (key >= " ") {
        value += key;
        stdout.write("*");
      }
    };
    stdin.on("data", onData);
  });
}

async function confirmReplacement(label: string) {
  return (await askVisible(`Replace the existing ${label}? [y/N] `)).toLowerCase() === "y";
}

function assertEnvIsIgnored() {
  if (!existsSync(GITIGNORE_FILE)) throw new Error(".gitignore is missing; refusing to create .env.local.");
  const rules = readFileSync(GITIGNORE_FILE, "utf8").split(/\r?\n/).map((line) => line.trim());
  if (!rules.some((rule) => rule === ".env.local" || rule === ".env.*.local" || rule === ".env*")) {
    throw new Error(".env.local is not ignored by Git; update .gitignore before running setup.");
  }
}

async function main() {
  assertEnvIsIgnored();
  const original = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8") : "";
  const existing = parseEnvironment(original);
  const replacements = new Map<string, string>();

  stdout.write("Treasury Scenario Studio local setup\n");
  stdout.write("Values are written only to .env.local, which is ignored by Git. Secret input is masked.\n\n");

  for (const field of fields) {
    const current = existing.get(field.name);
    const hint = current !== undefined
      ? field.secret ? " [currently set; Enter keeps it]" : ` [${current || "empty"}; Enter keeps it]`
      : field.defaultValue ? ` [${field.defaultValue}]` : " [optional]";
    let candidate = field.secret
      ? await askMasked(`${field.label}${hint}: `)
      : await askVisible(`${field.label}${hint}: `);

    if (!candidate) {
      replacements.set(field.name, current ?? field.defaultValue);
      continue;
    }
    if (candidate.toLowerCase() === "clear") candidate = "";
    const validationError = field.validate?.(candidate);
    if (validationError) throw new Error(`${field.name}: ${validationError}`);
    if (current !== undefined && candidate !== current && !await confirmReplacement(field.label)) {
      replacements.set(field.name, current);
      continue;
    }
    replacements.set(field.name, candidate);
  }

  if (!existing.has("NEXT_PUBLIC_DEMO_BANNER")) replacements.set("NEXT_PUBLIC_DEMO_BANNER", "true");
  if (!existing.has("MAX_UPLOAD_MB")) replacements.set("MAX_UPLOAD_MB", "10");
  writeFileSync(ENV_FILE, mergeEnvironment(original, replacements), { encoding: "utf8", mode: 0o600 });
  stdout.write("\nSaved .env.local. No secret values were displayed. Run `pnpm db:reset`, then `pnpm dev`.\n");
  if (replacements.get("OPENAI_API_KEY") && replacements.get("DEMO_MODE") !== "false") {
    stdout.write("A server-side key is set, but Mock AI remains active while DEMO_MODE=true. Rerun setup with DEMO_MODE=false and restart to enable OpenAI.\n");
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : "Setup failed"}\n`);
  process.exitCode = 1;
});
