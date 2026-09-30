"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import {
  Activity, ArrowLeft, ArrowRight, BadgeCheck, BookOpenCheck, Bot, BriefcaseBusiness, ChartNoAxesCombined,
  CircleGauge, FileChartColumn, FlaskConical, MessageSquareText, MonitorPlay, Settings2, ShieldCheck, X,
} from "lucide-react";
import { PROTOTYPE_DISCLAIMER, SYNTHETIC_LABEL } from "@/lib/seeds";
import { ScenarioCopilot } from "@/components/scenario-copilot";
import { useStudio } from "@/components/studio-provider";
import styles from "./app-shell.module.css";

const navigation = [
  { href: "/", label: "Command center", icon: CircleGauge, stage: "" },
  { href: "/capture", label: "Capture", icon: MessageSquareText, stage: "01" },
  { href: "/hypotheses", label: "Hypothesis Book", icon: BookOpenCheck, stage: "02" },
  { href: "/scenarios", label: "Scenario Studio", icon: FlaskConical, stage: "03" },
  { href: "/outcomes", label: "Outcomes", icon: ChartNoAxesCombined, stage: "04" },
  { href: "/backtest", label: "Backtest Lab", icon: Activity, stage: "05" },
];

const secondary = [
  { href: "/brief", label: "Executive brief", icon: FileChartColumn },
  { href: "/setup", label: "Setup status", icon: Settings2 },
];

const demoSteps = [
  { href: "/capture", label: "Capture", objective: "Interview a product owner and turn judgment into evidenced proposals." },
  { href: "/hypotheses", label: "Structure", objective: "Review the governed Hypothesis Book and its version history." },
  { href: "/scenarios", label: "Scenario", objective: "Translate a business narrative into confirmed factor paths." },
  { href: "/outcomes", label: "Decide", objective: "Read the NII decision, drivers, and assumption-to-result lineage." },
  { href: "/backtest", label: "Validate", objective: "Challenge modeled behavior and route calibration gaps for approval." },
  { href: "/brief", label: "Share", objective: "Close with an exportable executive brief and the expansion roadmap." },
] as const;

function Mark() {
  return (
    <svg viewBox="0 0 28 28" role="img" aria-label="Treasury Scenario Studio mark">
      <path d="M4 20.5h20M6.5 16.5h15M9 12.5h10M11.5 8.5h5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <circle cx="14" cy="4.5" r="1.7" fill="#53c4eb" />
    </svg>
  );
}

function pageName(pathname: string, appName: string) {
  return [...navigation, ...secondary].find((item) => item.href === pathname)?.label ?? appName;
}

function AppShellFrame({
  children,
  guidedMode,
  presentationMode,
}: {
  children: React.ReactNode;
  guidedMode: boolean;
  presentationMode: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { aiMode, currentRun, persistenceStatus } = useStudio();
  const appName = process.env.NEXT_PUBLIC_APP_NAME?.trim() || "Treasury Scenario Studio";
  const showDemoBanner = process.env.NEXT_PUBLIC_DEMO_BANNER !== "false";
  const activeDemoStep = demoSteps.findIndex((step) => step.href === pathname);
  const showDemoGuide = guidedMode || presentationMode;
  const guideStep = activeDemoStep >= 0 ? demoSteps[activeDemoStep] : null;

  function experienceHref(href: string) {
    if (!showDemoGuide) return href;
    const params = new URLSearchParams();
    params.set("guided", "1");
    if (presentationMode) params.set("present", "1");
    return `${href}?${params.toString()}`;
  }

  function setExperience(next: { guided: boolean; presentation: boolean }) {
    const params = new URLSearchParams(window.location.search);
    if (next.guided) params.set("guided", "1"); else params.delete("guided");
    if (next.presentation) params.set("present", "1"); else params.delete("present");
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  return (
    <div className={`app-grid ${presentationMode ? styles.presentation : ""}`}>
      <aside className="sidebar" aria-label="Primary navigation">
        <Link href={experienceHref("/")} className="brand" aria-label={`${appName} home`}>
          <span className="brand-mark"><Mark /></span>
          <span className="brand-copy">
            <span className="brand-name">{appName.toUpperCase()}</span>
            <span className="brand-sub">Judgment → outcomes</span>
          </span>
        </Link>
        <div className="nav-label">Workflow</div>
        <nav className="nav-list">
          {navigation.map(({ href, label, icon: Icon, stage }) => (
            <Link key={href} href={experienceHref(href)} className={`nav-item ${pathname === href ? "active" : ""}`} aria-current={pathname === href ? "page" : undefined}>
              <Icon aria-hidden="true" /><span>{label}</span>{stage && <span className="nav-stage">{stage}</span>}
            </Link>
          ))}
        </nav>
        <div className="nav-label nav-secondary">Reporting</div>
        <nav className="nav-list nav-secondary">
          {secondary.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={experienceHref(href)} className={`nav-item ${pathname === href ? "active" : ""}`} aria-current={pathname === href ? "page" : undefined}>
              <Icon aria-hidden="true" /><span>{label}</span>
            </Link>
          ))}
        </nav>
        <div className="sidebar-spacer" />
        <div className="mode-card" data-testid="mock-ai-indicator">
          <div className="mode-row"><span className="mode-title"><Bot aria-hidden="true" size={14} />{aiMode === "openai" ? "OpenAI configured" : "Deterministic demo"}</span><span className="mode-dot" aria-hidden="true" /></div>
          <p className="mode-copy">{aiMode === "openai" ? "Server-side provider selected. Credentials never reach the browser." : "Validated responses are active without a network dependency."}</p>
          <p className="mode-copy" style={{ marginTop: 5 }}>Audit store: {persistenceStatus === "error" ? "retry needed" : persistenceStatus}</p>
        </div>
      </aside>
      <div className="main-column">
        <header className="topbar">
          <div className="topbar-title">
            <div className="topbar-kicker">Balance-sheet intelligence</div>
            <div className="topbar-heading">{pageName(pathname, appName)}</div>
          </div>
          <div className="topbar-actions">
            <ScenarioCopilot />
            <button
              className={`btn btn-ghost ${styles.presentationButton}`}
              type="button"
              onClick={() => setExperience({ guided: true, presentation: !presentationMode })}
              aria-pressed={presentationMode}
              data-testid="presentation-mode-toggle"
            >
              <MonitorPlay aria-hidden="true" />
              <span>{presentationMode ? "Exit presentation" : "Present demo"}</span>
            </button>
            <span className="context-pill"><ShieldCheck aria-hidden="true" /> Assumption snapshot <strong>{currentRun.run.assumptionSnapshotVersion}</strong></span>
            <span className="context-pill"><BriefcaseBusiness aria-hidden="true" /> USD synthetic portfolio</span>
            <span className="user-chip" title="Demo operator">VM</span>
          </div>
        </header>
        {showDemoBanner && <div className="demo-banner" role="note"><BadgeCheck aria-hidden="true" />{SYNTHETIC_LABEL}</div>}
        {showDemoGuide && (
          <section className={styles.storybar} aria-label="Guided demonstration">
            <div className={styles.storyCopy}>
              <span className={styles.storyKicker}>{guideStep ? `Guided demo · Step ${activeDemoStep + 1} of ${demoSteps.length}` : "Guided demo · Opening"}</span>
              <strong>{guideStep?.label ?? "Start with the decision context"}</strong>
              <span>{guideStep?.objective ?? "Follow one governed line from stakeholder judgment to an executive-ready outcome."}</span>
            </div>
            <nav className={styles.storyActions} aria-label="Demo step navigation">
              {activeDemoStep > 0 && <Link className="btn btn-ghost" href={experienceHref(demoSteps[activeDemoStep - 1].href)}><ArrowLeft aria-hidden="true" />Previous</Link>}
              {activeDemoStep === 0 && <Link className="btn btn-ghost" href={experienceHref("/")}><ArrowLeft aria-hidden="true" />Overview</Link>}
              {activeDemoStep < 0 && <Link className="btn btn-primary" href={experienceHref(demoSteps[0].href)}>Begin capture<ArrowRight aria-hidden="true" /></Link>}
              {activeDemoStep >= 0 && activeDemoStep < demoSteps.length - 1 && <Link className="btn btn-primary" href={experienceHref(demoSteps[activeDemoStep + 1].href)}>Next: {demoSteps[activeDemoStep + 1].label}<ArrowRight aria-hidden="true" /></Link>}
              {activeDemoStep === demoSteps.length - 1 && <Link className="btn btn-primary" href={experienceHref("/")}>Return to command center<ArrowRight aria-hidden="true" /></Link>}
              <button className={styles.closeGuide} type="button" onClick={() => setExperience({ guided: false, presentation: false })} aria-label="Close guided demonstration"><X aria-hidden="true" /></button>
            </nav>
          </section>
        )}
        <main id="main-content">{children}</main>
        <footer className="footer-disclaimer"><strong>{SYNTHETIC_LABEL}</strong> {PROTOTYPE_DISCLAIMER}</footer>
      </div>
    </div>
  );
}

function AppShellExperience({ children }: { children: React.ReactNode }) {
  const searchParams = useSearchParams();
  return (
    <AppShellFrame
      guidedMode={searchParams.get("guided") === "1"}
      presentationMode={searchParams.get("present") === "1"}
    >
      {children}
    </AppShellFrame>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<AppShellFrame guidedMode={false} presentationMode={false}>{children}</AppShellFrame>}>
      <AppShellExperience>{children}</AppShellExperience>
    </Suspense>
  );
}
