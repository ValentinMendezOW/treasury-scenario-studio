"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Bot, CheckCircle2, CircleAlert, Database, FileText, KeyRound, RefreshCw,
  Server, ShieldCheck, TerminalSquare,
} from "lucide-react";
import { CardHeader, PageHeader } from "@/components/primitives";

interface HealthState {
  database?: "connected" | "error";
  seed?: "loaded" | "missing";
  ai?: "openai" | "mock";
  uploadParser?: "available" | "error";
  demoMode?: boolean;
  productCount?: number;
  openAiConfigured?: boolean;
}

const healthyDefaults: HealthState = { database: "connected", seed: "loaded", ai: "mock", uploadParser: "available", demoMode: true, productCount: 0 };
const unavailable: HealthState = { database: "error", seed: "missing", ai: "mock", uploadParser: "error", demoMode: true, productCount: 0 };

export default function SetupPage() {
  const [health, setHealth] = useState<HealthState>(unavailable);
  const [checking, setChecking] = useState(true);
  const [message, setMessage] = useState("Checking local services…");

  async function check() {
    setChecking(true);
    try {
      const response = await fetch("/api/health", { cache: "no-store" });
      if (!response.ok) throw new Error("Health endpoint unavailable");
      const value = await response.json() as HealthState;
      setHealth({ ...healthyDefaults, ...value });
      setMessage("All required local services responded successfully.");
    } catch {
      setHealth(unavailable);
      setMessage("Health checks failed. Confirm the development server is running, then run corepack pnpm db:reset if the database is missing.");
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    let active = true;
    fetch("/api/health", { cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error("Health endpoint unavailable");
        return response.json() as Promise<HealthState>;
      })
      .then((value) => {
        if (!active) return;
        setHealth({ ...healthyDefaults, ...value });
        setMessage("All required local services responded successfully.");
      })
      .catch(() => {
        if (!active) return;
        setHealth(unavailable);
        setMessage("Health checks failed. Confirm the development server is running, then run corepack pnpm db:reset if the database is missing.");
      })
      .finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, []);

  const statuses = [
    { name: "Database", value: health.database === "connected" ? "Connected" : "Error", detail: "SQLite · local replaceable adapter", icon: Database, ok: health.database === "connected" },
    { name: "Seed data", value: health.seed === "loaded" ? "Loaded" : "Missing", detail: `${health.productCount ?? 0} synthetic products · 36 history months`, icon: Server, ok: health.seed === "loaded" },
    { name: "OpenAI integration", value: health.ai === "openai" ? "Configured" : "Demo mode", detail: health.ai === "openai" ? "Server-side credential detected · authentication is verified on use" : health.openAiConfigured ? "Credential retained server-side; deterministic demo responses are intentionally active" : "Deterministic provider · no credential or network call", icon: Bot, ok: true },
    { name: "Upload parser", value: health.uploadParser === "available" ? "Available" : "Error", detail: "TXT · Markdown · CSV · DOCX · PDF", icon: FileText, ok: health.uploadParser === "available" },
    { name: "Demo mode", value: health.demoMode ? "Active" : "Inactive", detail: "Full workflow available without an API key", icon: ShieldCheck, ok: true },
  ];

  return (
    <div className="page" data-testid="setup-status">
      <PageHeader eyebrow="Local setup" title="Environment readiness" subtitle="Treasury Scenario Studio is local-first. Secrets remain server-side, synthetic data is repeatable, and deterministic demo AI supports the complete journey without network access." actions={<button className="btn btn-ghost" onClick={check} disabled={checking}><RefreshCw className={checking ? "spin" : ""} aria-hidden="true" />Run checks</button>} />

      <section className="card" style={{ maxWidth: 1000, margin: "0 auto", overflow: "hidden" }}>
        <div style={{ padding: "28px 30px", background: "var(--navy)", color: "white", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 20 }}><div><div className="eyebrow" style={{ color: "#7bcce9" }}>System status</div><h2 style={{ font: "500 25px Georgia, serif", marginBottom: 5 }}>{statuses.every((item) => item.ok) ? "Ready for the guided demonstration" : "One setup item needs attention"}</h2><p style={{ margin: 0, color: "#c2d5e5", fontSize: 10 }}>{message}</p></div>{statuses.every((item) => item.ok) ? <CheckCircle2 size={36} color="#72d0a8" /> : <CircleAlert size={36} color="#f4bd61" />}</div>
        <div className="card-body grid grid-2" style={{ padding: 24 }}>
          {statuses.map(({ name, value, detail, icon: Icon, ok }) => <div className="assumption-card" key={name} style={{ display: "grid", gridTemplateColumns: "36px 1fr auto", alignItems: "center", gap: 11 }}><span style={{ width: 36, height: 36, borderRadius: 8, background: ok ? "#eaf4ef" : "#fff2dc", display: "grid", placeItems: "center" }}><Icon size={17} color={ok ? "var(--teal)" : "var(--amber)"} /></span><span><strong className="assumption-name">{name}</strong><span className="helper" style={{ display: "block", marginTop: 3 }}>{detail}</span></span><span className={`chip ${ok ? (value === "Demo mode" ? "chip-mock" : "chip-approved") : "chip-rejected"}`}>{value}</span></div>)}
        </div>
        <div className="card-body" style={{ borderTop: "1px solid var(--line)", background: "#f8fafc", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16 }}><div><strong style={{ fontSize: 10 }}>No key configured? That is expected.</strong><p className="helper" style={{ margin: "4px 0 0" }}>The deterministic demo includes schema-identical mock interview, scenario, and calibration responses.</p></div><Link className="btn btn-primary" href="/">Continue in deterministic demo mode</Link></div>
      </section>

      <section className="grid grid-2" style={{ maxWidth: 1000, margin: "16px auto 0" }}>
        <div className="card">
          <CardHeader title="Configure a live provider safely" caption="Never paste the credential into a browser field or expose it as NEXT_PUBLIC_*." action={<KeyRound size={15} color="var(--navy)" />} />
           <div className="card-body"><div className="callout"><strong>Recommended:</strong> run the masked setup command and enter a replacement key only when prompted locally.</div><pre style={{ margin: "13px 0", padding: 13, borderRadius: 8, background: "#101d2e", color: "#cae6f5", fontSize: 10, overflow: "auto" }}><code>corepack pnpm run setup</code></pre><ol className="section-copy" style={{ paddingLeft: 17, marginBottom: 0 }}><li>The prompt is masked and never echoes the key.</li><li>Values are written to gitignored <code>.env.local</code>.</li><li>Set <code>DEMO_MODE=false</code> in the same setup flow, then restart the development server to enable OpenAI.</li></ol></div>
        </div>
        <div className="card">
          <CardHeader title="Repeatable local data" caption="Migrate, seed, or restore the original synthetic state at any time." action={<TerminalSquare size={15} color="var(--navy)" />} />
          <div className="card-body"><pre style={{ margin: 0, padding: 13, borderRadius: 8, background: "#101d2e", color: "#cae6f5", fontSize: 10, lineHeight: 1.8, overflow: "auto" }}><code>corepack pnpm db:migrate{"\n"}corepack pnpm db:seed{"\n"}corepack pnpm db:reset</code></pre><div className="callout warn" style={{ marginTop: 13 }}><strong>Reset replaces demonstration records only.</strong><br />The database contains synthetic inputs; exported files are not deleted.</div></div>
        </div>
      </section>

      <section className="card" style={{ maxWidth: 1000, margin: "16px auto 0" }}><CardHeader title="Prototype boundary" caption="Controls designed into the demonstration." /><div className="card-body grid grid-3"><div className="callout success"><strong>Server-only secrets</strong><br />The OpenAI SDK is imported only by server routes.</div><div className="callout success"><strong>Untrusted uploads</strong><br />Size, MIME, filename, and extracted text are bounded.</div><div className="callout success"><strong>Deterministic finance</strong><br />AI interprets inputs; pure functions calculate outcomes.</div></div></section>
    </div>
  );
}
