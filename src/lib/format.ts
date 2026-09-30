export function formatMoney(value: number, compact = true) {
  const absolute = Math.abs(value);
  const sign = value < 0 ? "−" : "";
  if (compact && absolute >= 1_000_000_000) return `${sign}$${(absolute / 1_000_000_000).toFixed(2)}B`;
  if (compact && absolute >= 1_000_000) return `${sign}$${(absolute / 1_000_000).toFixed(1)}MM`;
  if (compact && absolute >= 1_000) return `${sign}$${(absolute / 1_000).toFixed(1)}K`;
  return `${sign}$${absolute.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

export function formatRate(value: number, digits = 2) {
  return `${(value * 100).toFixed(digits)}%`;
}

export function formatBps(value: number) {
  const bps = Math.round(value * 10_000);
  return `${bps > 0 ? "+" : bps < 0 ? "−" : ""}${Math.abs(bps)} bp`;
}

export function formatPercent(value: number, digits = 0) {
  return `${(value * 100).toFixed(digits)}%`;
}

export function downloadFile(name: string, contents: string, type: string) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}
