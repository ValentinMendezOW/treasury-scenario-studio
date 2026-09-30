import "server-only";

import type { UntrustedSection } from "./security";

export const DEFAULT_RISK_FACTOR_IDS = [
  "policy-rate",
  "sofr",
  "prime-rate",
  "mortgage-rate",
  "competitor-rate",
  "prepayment-index",
] as const;

const APPROVED_RISK_FACTOR_IDS = new Set<string>(DEFAULT_RISK_FACTOR_IDS);

export function normalizeEvidenceText(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase("en-US").replace(/\s+/g, " ").trim();
}

export function sourceContains(source: string, excerpt: string) {
  const normalizedExcerpt = normalizeEvidenceText(excerpt);
  return normalizedExcerpt.length > 0
    && normalizeEvidenceText(source).includes(normalizedExcerpt);
}

export function resolveEvidenceSection(
  sections: readonly UntrustedSection[],
  reference: string,
) {
  const direct = sections.find((section) => section.id === reference);
  if (direct) return direct;
  return sections.find((section) => sourceContains(section.content, reference));
}

export function riskFactorIdsFrom(value: unknown) {
  const ids = new Set<string>();
  const visited = new WeakSet<object>();

  function visit(item: unknown, depth: number) {
    if (depth > 8) return;
    if (typeof item === "string") {
      const id = item.trim();
      if (APPROVED_RISK_FACTOR_IDS.has(id)) ids.add(id);
      return;
    }
    if (!item || typeof item !== "object" || visited.has(item)) return;
    visited.add(item);
    if (Array.isArray(item)) {
      item.forEach((entry) => visit(entry, depth + 1));
      return;
    }

    const record = item as Record<string, unknown>;
    for (const key of ["id", "riskFactorId"] as const) {
      if (typeof record[key] === "string" && APPROVED_RISK_FACTOR_IDS.has(record[key].trim())) {
        ids.add(record[key].trim());
      }
    }
    Object.values(record).forEach((entry) => {
      if (entry && typeof entry === "object") visit(entry, depth + 1);
    });
  }

  visit(value, 0);
  return ids;
}

export function finiteNumbersFrom(value: unknown) {
  const values: number[] = [];
  const visited = new WeakSet<object>();

  function visit(item: unknown, depth: number) {
    if (depth > 10) return;
    if (typeof item === "number" && Number.isFinite(item)) {
      values.push(item);
      return;
    }
    if (!item || typeof item !== "object" || visited.has(item)) return;
    visited.add(item);
    Object.values(item).forEach((entry) => visit(entry, depth + 1));
  }

  visit(value, 0);
  return values;
}

export function scalarValuesFrom(value: unknown) {
  const values: Array<number | string> = [];
  const visited = new WeakSet<object>();

  function visit(item: unknown, depth: number) {
    if (depth > 10) return;
    if ((typeof item === "number" && Number.isFinite(item)) || typeof item === "string") {
      values.push(item);
      return;
    }
    if (!item || typeof item !== "object" || visited.has(item)) return;
    visited.add(item);
    Object.values(item).forEach((entry) => visit(entry, depth + 1));
  }

  visit(value, 0);
  return values;
}

export function scalarIsSupplied(
  supplied: readonly (number | string)[],
  candidate: number | string,
) {
  return typeof candidate === "number"
    ? supplied.some((value) => typeof value === "number" && Object.is(value, candidate))
    : supplied.some(
        (value) => typeof value === "string"
          && normalizeEvidenceText(value) === normalizeEvidenceText(candidate),
      );
}
