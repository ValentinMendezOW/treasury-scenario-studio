"use client";

import type { ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import type { AuditRecord } from "./studio-provider";

export function PageHeader({ eyebrow, title, subtitle, actions }: { eyebrow: string; title: string; subtitle: string; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div><p className="eyebrow">{eyebrow}</p><h1 className="page-title">{title}</h1><p className="page-subtitle">{subtitle}</p></div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export function StatusChip({ status }: { status: string }) {
  const normalized = status.toLowerCase().replaceAll(" ", "-");
  return <span className={`chip chip-${normalized}`}>{status}</span>;
}

export function KpiCard({ label, value, foot, trend, icon }: { label: string; value: string; foot: string; trend?: "good" | "bad"; icon?: ReactNode }) {
  return (
    <div className="card kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      <div className={`kpi-foot ${trend ?? ""}`}>{icon ?? (trend === "good" ? <ArrowUpRight aria-hidden="true" /> : trend === "bad" ? <ArrowDownRight aria-hidden="true" /> : null)}{foot}</div>
    </div>
  );
}

export function ConfidenceRing({ value, label }: { value: number; label?: string }) {
  return <div className="confidence-ring" style={{ "--value": Math.round(value * 100) } as React.CSSProperties} title={label ?? `${Math.round(value * 100)}% confidence`}><span>{Math.round(value * 100)}</span></div>;
}

export function CardHeader({ title, caption, action }: { title: string; caption?: string; action?: ReactNode }) {
  return <div className="card-head"><div><h2 className="card-title">{title}</h2>{caption && <p className="card-caption">{caption}</p>}</div>{action}</div>;
}

export function AuditList({ records, limit }: { records: AuditRecord[]; limit?: number }) {
  return <div className="audit-list">{records.slice(0, limit).map((record) => <div className="audit-item" key={record.id}><span className="audit-dot" /><div><div className="audit-title">{record.title}</div><div className="audit-copy">{record.detail}</div></div><span className="audit-time">{record.time}</span></div>)}</div>;
}
