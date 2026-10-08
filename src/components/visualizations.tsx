"use client";

import type { ReactNode } from "react";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { AttributionBridge, RateBacktestPoint } from "@/lib/domain";
import type { RateCurvePoint } from "@/lib/engine/rate";

const COLORS = {
  navy: "#0a347a",
  cyan: "#159fd3",
  teal: "#138a78",
  rose: "#b64e72",
  amber: "#b7771a",
  green: "#4d7f2a",
  ink: "#17212b",
  subtle: "#607080",
  grid: "#e8edf2",
} as const;

const SERIES_COLORS = [
  COLORS.navy,
  COLORS.cyan,
  COLORS.teal,
  COLORS.rose,
  COLORS.amber,
  COLORS.green,
] as const;

const AXIS_TICK = { fill: COLORS.subtle, fontSize: 10 } as const;
const TOOLTIP_STYLE = {
  background: "#fff",
  border: "1px solid #d8e1e9",
  borderRadius: 8,
  boxShadow: "0 8px 22px rgba(10, 52, 122, .1)",
  color: COLORS.ink,
  fontSize: 11,
} as const;

export type ChartValueFormatter = (value: number) => string;
export type ChartPeriod = string | number;

function compact(value: number): string {
  const absolute = Math.abs(value);
  const sign = value < 0 ? "−" : "";
  const scaled = absolute >= 1_000_000_000 ? absolute / 1_000_000_000
    : absolute >= 1_000_000 ? absolute / 1_000_000
      : absolute >= 1_000 ? absolute / 1_000
        : absolute;
  const suffix = absolute >= 1_000_000_000 ? "B" : absolute >= 1_000_000 ? "M" : absolute >= 1_000 ? "K" : "";
  const digits = scaled >= 100 || !suffix ? 0 : 1;
  return `${sign}${scaled.toFixed(digits).replace(/\.0$/, "")}${suffix}`;
}

function formatMoney(value: number): string {
  const compactValue = compact(value);
  return compactValue.startsWith("−") ? `−$${compactValue.slice(1)}` : `$${compactValue}`;
}

function formatNumber(value: number): string {
  return compact(value);
}

function formatRate(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

function formatPeriod(value: ChartPeriod): string {
  return typeof value === "number" ? `M${value}` : value;
}

function formatTooltipPeriod(value: ReactNode): string {
  return typeof value === "number" || typeof value === "string" ? formatPeriod(value) : "";
}

function ChartFrame({
  summary,
  height = 260,
  small = false,
  children,
}: {
  summary: string;
  height?: number;
  small?: boolean;
  children: ReactNode;
}) {
  return (
    <figure
      className={small ? "chart chart-sm" : "chart"}
      style={{ margin: 0, minHeight: small ? height : undefined, position: "relative" }}
    >
      <div aria-hidden="true" style={{ height, width: "100%" }}>
        {children}
      </div>
      <figcaption className="chart-summary">{summary}</figcaption>
    </figure>
  );
}

function EmptyChart({ summary, small = false }: { summary: string; small?: boolean }) {
  return (
    <div className={`${small ? "chart chart-sm" : "chart"} empty-state`} role="status">
      {summary}
    </div>
  );
}

function periodCountLabel(count: number): string {
  return `${count} period${count === 1 ? "" : "s"}`;
}

export interface MonthlyNiiPoint {
  month: ChartPeriod;
  baselineNii: number;
  scenarioNii: number;
}

export interface NiiComparisonChartProps {
  data: readonly MonthlyNiiPoint[];
  height?: number;
  summary?: string;
  valueFormatter?: ChartValueFormatter;
}

/** Monthly baseline and scenario NII. Values must be deterministic engine outputs. */
export function NiiComparisonChart({
  data,
  height = 280,
  summary,
  valueFormatter = formatMoney,
}: NiiComparisonChartProps) {
  if (data.length === 0) return <EmptyChart summary="No monthly NII results available." />;
  const latest = data[data.length - 1]!;
  const accessibleSummary =
    summary ??
    `Baseline and scenario NII across ${periodCountLabel(data.length)}. ` +
      `In ${formatPeriod(latest.month)}, baseline NII is ${valueFormatter(latest.baselineNii)} ` +
      `and scenario NII is ${valueFormatter(latest.scenarioNii)}.`;

  return (
    <ChartFrame summary={accessibleSummary} height={height}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: 4 }}>
          <CartesianGrid stroke={COLORS.grid} strokeDasharray="2 4" vertical={false} />
          <XAxis
            dataKey="month"
            tick={AXIS_TICK}
            tickFormatter={formatPeriod}
            tickLine={false}
            axisLine={{ stroke: COLORS.grid }}
            interval="preserveStartEnd"
          />
          <YAxis
            tick={AXIS_TICK}
            tickFormatter={valueFormatter}
            tickLine={false}
            axisLine={false}
            width={58}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            formatter={(value, name) => [valueFormatter(Number(value)), name]}
            labelFormatter={formatTooltipPeriod}
          />
          <Legend wrapperStyle={{ color: COLORS.subtle, fontSize: 10, paddingTop: 8 }} />
          <Area
            type="monotone"
            dataKey="baselineNii"
            name="Baseline NII"
            stroke={COLORS.navy}
            fill={COLORS.navy}
            fillOpacity={0.08}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 3 }}
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="scenarioNii"
            name="Scenario NII"
            stroke={COLORS.rose}
            strokeWidth={2.25}
            dot={false}
            activeDot={{ r: 3 }}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export interface ProductContributionPoint {
  product: string;
  contribution: number;
}

export interface ProductContributionChartProps {
  data: readonly ProductContributionPoint[];
  height?: number;
  summary?: string;
  valueFormatter?: ChartValueFormatter;
}

/** Signed NII contribution by product, centered on zero. */
export function ProductContributionChart({
  data,
  height = Math.max(210, data.length * 34 + 48),
  summary,
  valueFormatter = formatMoney,
}: ProductContributionChartProps) {
  if (data.length === 0) return <EmptyChart summary="No product contributions available." />;
  const largest = data.reduce((current, point) =>
    Math.abs(point.contribution) > Math.abs(current.contribution) ? point : current,
  );
  const accessibleSummary =
    summary ??
    `${data.length} product NII contributions. The largest absolute contribution is ` +
      `${largest.product} at ${valueFormatter(largest.contribution)}.`;

  return (
    <ChartFrame summary={accessibleSummary} height={height}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          layout="vertical"
          margin={{ top: 4, right: 18, bottom: 4, left: 4 }}
        >
          <CartesianGrid stroke={COLORS.grid} strokeDasharray="2 4" horizontal={false} />
          <XAxis
            type="number"
            tick={AXIS_TICK}
            tickFormatter={valueFormatter}
            tickLine={false}
            axisLine={{ stroke: COLORS.grid }}
          />
          <YAxis
            type="category"
            dataKey="product"
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={false}
            width={112}
          />
          <ReferenceLine x={0} stroke="#aebbc6" />
          <Tooltip
            cursor={{ fill: "#f7f9fb" }}
            contentStyle={TOOLTIP_STYLE}
            formatter={(value) => [valueFormatter(Number(value)), "NII contribution"]}
          />
          <Bar dataKey="contribution" radius={[0, 4, 4, 0]} minPointSize={2} isAnimationActive={false}>
            {data.map((point) => (
              <Cell
                key={point.product}
                fill={point.contribution >= 0 ? COLORS.teal : COLORS.rose}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

interface WaterfallRow {
  label: string;
  range: [number, number];
  value: number;
  color: string;
}

function buildWaterfallRows(
  startingValue: number,
  steps: readonly Omit<WaterfallRow, "range">[],
): { rows: WaterfallRow[]; total: number } {
  return steps.reduce<{ rows: WaterfallRow[]; total: number }>((state, step) => {
    const total = state.total + step.value;
    return {
      total,
      rows: [
        ...state.rows,
        {
          ...step,
          range: [Math.min(state.total, total), Math.max(state.total, total)],
        },
      ],
    };
  }, { rows: [], total: startingValue });
}

function WaterfallChart({
  rows,
  summary,
  height,
  valueFormatter,
}: {
  rows: readonly WaterfallRow[];
  summary: string;
  height: number;
  valueFormatter: ChartValueFormatter;
}) {
  return (
    <ChartFrame summary={summary} height={height}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 12, right: 12, bottom: 8, left: 4 }}>
          <CartesianGrid stroke={COLORS.grid} strokeDasharray="2 4" vertical={false} />
          <XAxis
            dataKey="label"
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={{ stroke: COLORS.grid }}
            interval={0}
          />
          <YAxis
            tick={AXIS_TICK}
            tickFormatter={valueFormatter}
            tickLine={false}
            axisLine={false}
            width={58}
          />
          <ReferenceLine y={0} stroke="#aebbc6" />
          <Tooltip
            cursor={{ fill: "#f7f9fb" }}
            content={({ active, payload }) => {
              const row = payload?.[0]?.payload as WaterfallRow | undefined;
              if (!active || !row) return null;
              return (
                <div style={TOOLTIP_STYLE}>
                  <div style={{ padding: "8px 10px" }}>
                    <strong>{row.label}</strong>
                    <div style={{ marginTop: 3 }}>{valueFormatter(row.value)}</div>
                  </div>
                </div>
              );
            }}
          />
          <Bar dataKey="range" radius={[4, 4, 0, 0]} minPointSize={2} isAnimationActive={false}>
            {rows.map((row) => (
              <Cell key={row.label} fill={row.color} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export interface ProductContributionWaterfallChartProps
  extends ProductContributionChartProps {
  totalLabel?: string;
}

/** Cumulative product contributions ending in a reconciled total bar. */
export function ProductContributionWaterfallChart({
  data,
  height = 260,
  summary,
  valueFormatter = formatMoney,
  totalLabel = "Total",
}: ProductContributionWaterfallChartProps) {
  if (data.length === 0) return <EmptyChart summary="No product contributions available." />;
  const waterfall = buildWaterfallRows(
    0,
    data.map((point) => ({
      label: point.product,
      value: point.contribution,
      color: point.contribution >= 0 ? COLORS.teal : COLORS.rose,
    })),
  );
  const rows: WaterfallRow[] = [
    ...waterfall.rows,
    {
      label: totalLabel,
      range: [Math.min(0, waterfall.total), Math.max(0, waterfall.total)],
      value: waterfall.total,
      color: COLORS.navy,
    },
  ];
  const accessibleSummary =
    summary ??
    `${data.length} product contributions accumulate to ${valueFormatter(waterfall.total)}.`;

  return (
    <WaterfallChart
      rows={rows}
      summary={accessibleSummary}
      height={height}
      valueFormatter={valueFormatter}
    />
  );
}

export interface AttributionBridgeChartProps {
  bridge: AttributionBridge;
  height?: number;
  summary?: string;
  valueFormatter?: ChartValueFormatter;
}

/** Baseline-to-scenario price, volume, and interaction attribution bridge. */
export function AttributionBridgeChart({
  bridge,
  height = 270,
  summary,
  valueFormatter = formatMoney,
}: AttributionBridgeChartProps) {
  const effects = [
    { label: "Price", value: bridge.priceEffect, color: COLORS.cyan },
    { label: "Volume", value: bridge.volumeEffect, color: COLORS.teal },
    { label: "Interaction", value: bridge.interactionEffect, color: COLORS.amber },
  ];
  const waterfall = buildWaterfallRows(bridge.baselineNii, effects);
  const rows: WaterfallRow[] = [
    {
      label: "Baseline",
      range: [Math.min(0, bridge.baselineNii), Math.max(0, bridge.baselineNii)],
      value: bridge.baselineNii,
      color: COLORS.navy,
    },
    ...waterfall.rows,
    {
      label: "Scenario",
      range: [Math.min(0, bridge.scenarioNii), Math.max(0, bridge.scenarioNii)],
      value: bridge.scenarioNii,
      color: COLORS.rose,
    },
  ];
  const accessibleSummary =
    summary ??
    `NII attribution bridge from ${valueFormatter(bridge.baselineNii)} baseline to ` +
      `${valueFormatter(bridge.scenarioNii)} scenario: price ${valueFormatter(bridge.priceEffect)}, ` +
      `volume ${valueFormatter(bridge.volumeEffect)}, and interaction ` +
      `${valueFormatter(bridge.interactionEffect)}.`;

  return (
    <WaterfallChart
      rows={rows}
      summary={accessibleSummary}
      height={height}
      valueFormatter={valueFormatter}
    />
  );
}

export interface FactorPathPoint {
  period: ChartPeriod;
  value: number;
}

export interface FactorPathSeries {
  id: string;
  label: string;
  points: readonly FactorPathPoint[];
  color?: string;
}

export interface FactorPathChartProps {
  series: readonly FactorPathSeries[];
  height?: number;
  summary?: string;
  valueFormatter?: ChartValueFormatter;
}

type SeriesRow = Record<string, string | number | undefined> & { period: ChartPeriod };

function mergeSeries(series: readonly FactorPathSeries[]): SeriesRow[] {
  const rows = new Map<string, SeriesRow>();
  series.forEach((path, seriesIndex) => {
    path.points.forEach((point) => {
      const key = `${typeof point.period}:${String(point.period)}`;
      const row = rows.get(key) ?? { period: point.period };
      row[`series${seriesIndex}`] = point.value;
      rows.set(key, row);
    });
  });
  return [...rows.values()];
}

/** One or more scenario factor paths on a common scale. */
export function FactorPathChart({
  series,
  height = 270,
  summary,
  valueFormatter = formatRate,
}: FactorPathChartProps) {
  const rows = mergeSeries(series);
  if (series.length === 0 || rows.length === 0) {
    return <EmptyChart summary="No scenario factor paths available." />;
  }
  const endpoints = series
    .map((path) => {
      const point = path.points[path.points.length - 1];
      return point ? `${path.label} ${valueFormatter(point.value)}` : null;
    })
    .filter((value): value is string => value !== null)
    .join(", ");
  const accessibleSummary =
    summary ??
    `${series.length} scenario factor path${series.length === 1 ? "" : "s"} across ` +
      `${periodCountLabel(rows.length)}. Latest values: ${endpoints}.`;

  return (
    <ChartFrame summary={accessibleSummary} height={height}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 4, left: 4 }}>
          <CartesianGrid stroke={COLORS.grid} strokeDasharray="2 4" vertical={false} />
          <XAxis
            dataKey="period"
            tick={AXIS_TICK}
            tickFormatter={formatPeriod}
            tickLine={false}
            axisLine={{ stroke: COLORS.grid }}
            interval="preserveStartEnd"
          />
          <YAxis
            tick={AXIS_TICK}
            tickFormatter={valueFormatter}
            tickLine={false}
            axisLine={false}
            width={52}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            formatter={(value, name) => [valueFormatter(Number(value)), name]}
            labelFormatter={formatTooltipPeriod}
          />
          <Legend wrapperStyle={{ color: COLORS.subtle, fontSize: 10, paddingTop: 8 }} />
          {series.map((path, index) => (
            <Line
              key={path.id}
              type="monotone"
              dataKey={`series${index}`}
              name={path.label}
              stroke={path.color ?? SERIES_COLORS[index % SERIES_COLORS.length]}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 3 }}
              connectNulls
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export interface ProductPathPoint {
  period: ChartPeriod;
  clientRate: number;
  volume: number;
}

export interface ProductPathChartProps {
  data: readonly ProductPathPoint[];
  height?: number;
  summary?: string;
  volumeLabel?: string;
  volumeFormatter?: ChartValueFormatter;
}

/** Product client-rate and volume paths on independent axes. */
export function ProductPathChart({
  data,
  height = 275,
  summary,
  volumeLabel = "Volume",
  volumeFormatter = formatMoney,
}: ProductPathChartProps) {
  if (data.length === 0) return <EmptyChart summary="No product path results available." />;
  const latest = data[data.length - 1]!;
  const accessibleSummary =
    summary ??
    `Client rate and ${volumeLabel.toLowerCase()} across ${periodCountLabel(data.length)}. ` +
      `In ${formatPeriod(latest.period)}, client rate is ${formatRate(latest.clientRate)} ` +
      `and ${volumeLabel.toLowerCase()} is ${volumeFormatter(latest.volume)}.`;

  return (
    <ChartFrame summary={accessibleSummary} height={height}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 6, bottom: 4, left: 6 }}>
          <CartesianGrid stroke={COLORS.grid} strokeDasharray="2 4" vertical={false} />
          <XAxis
            dataKey="period"
            tick={AXIS_TICK}
            tickFormatter={formatPeriod}
            tickLine={false}
            axisLine={{ stroke: COLORS.grid }}
            interval="preserveStartEnd"
          />
          <YAxis
            yAxisId="rate"
            tick={AXIS_TICK}
            tickFormatter={formatRate}
            tickLine={false}
            axisLine={false}
            width={48}
          />
          <YAxis
            yAxisId="volume"
            orientation="right"
            tick={AXIS_TICK}
            tickFormatter={volumeFormatter}
            tickLine={false}
            axisLine={false}
            width={58}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            formatter={(value, name) => [
              name === "Client rate" ? formatRate(Number(value)) : volumeFormatter(Number(value)),
              name,
            ]}
            labelFormatter={formatTooltipPeriod}
          />
          <Legend wrapperStyle={{ color: COLORS.subtle, fontSize: 10, paddingTop: 8 }} />
          <Area
            yAxisId="volume"
            type="monotone"
            dataKey="volume"
            name={volumeLabel}
            stroke={COLORS.teal}
            fill={COLORS.teal}
            fillOpacity={0.11}
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
          />
          <Line
            yAxisId="rate"
            type="monotone"
            dataKey="clientRate"
            name="Client rate"
            stroke={COLORS.rose}
            strokeWidth={2.25}
            dot={false}
            activeDot={{ r: 3 }}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export interface BacktestChartProps {
  data: readonly RateBacktestPoint[];
  height?: number;
  summary?: string;
}

/** Actual-versus-predicted client rates with a synchronized residual panel. */
export function BacktestChart({ data, height = 340, summary }: BacktestChartProps) {
  if (data.length === 0) return <EmptyChart summary="No backtest observations available." />;
  const largestResidual = data.reduce((current, point) =>
    Math.abs(point.residual) > Math.abs(current.residual) ? point : current,
  );
  const accessibleSummary =
    summary ??
    `Actual and predicted client rates across ${data.length} observations. ` +
      `The largest absolute residual is ${formatRate(Math.abs(largestResidual.residual))} ` +
      `on ${largestResidual.date}.`;

  return (
    <ChartFrame summary={accessibleSummary} height={height}>
      <div style={{ display: "grid", gridTemplateRows: "minmax(0, 2fr) minmax(0, 1fr)", height: "100%" }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} syncId="rate-backtest" margin={{ top: 8, right: 12, bottom: 2, left: 4 }}>
            <CartesianGrid stroke={COLORS.grid} strokeDasharray="2 4" vertical={false} />
            <XAxis dataKey="date" tick={false} tickLine={false} axisLine={{ stroke: COLORS.grid }} />
            <YAxis
              tick={AXIS_TICK}
              tickFormatter={formatRate}
              tickLine={false}
              axisLine={false}
              width={48}
            />
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              formatter={(value, name) => [formatRate(Number(value)), name]}
            />
            <Legend wrapperStyle={{ color: COLORS.subtle, fontSize: 10, paddingTop: 4 }} />
            <Line
              type="monotone"
              dataKey="actualClientRate"
              name="Actual"
              stroke={COLORS.navy}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 3 }}
              isAnimationActive={false}
            />
            <Line
              type="monotone"
              dataKey="predictedClientRate"
              name="Predicted"
              stroke={COLORS.cyan}
              strokeDasharray="5 3"
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 3 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} syncId="rate-backtest" margin={{ top: 6, right: 12, bottom: 2, left: 4 }}>
            <CartesianGrid stroke={COLORS.grid} strokeDasharray="2 4" vertical={false} />
            <XAxis
              dataKey="date"
              tick={AXIS_TICK}
              tickLine={false}
              axisLine={{ stroke: COLORS.grid }}
              interval="preserveStartEnd"
            />
            <YAxis
              tick={AXIS_TICK}
              tickFormatter={formatRate}
              tickLine={false}
              axisLine={false}
              width={48}
            />
            <ReferenceLine y={0} stroke="#aebbc6" />
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              formatter={(value) => [formatRate(Number(value)), "Residual"]}
            />
            <Bar dataKey="residual" name="Residual" minPointSize={2} isAnimationActive={false}>
              {data.map((point) => (
                <Cell
                  key={point.date}
                  fill={point.residual >= 0 ? COLORS.teal : COLORS.rose}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </ChartFrame>
  );
}

export interface TornadoPoint {
  label: string;
  downside: number;
  upside: number;
}

export interface TornadoChartProps {
  data: readonly TornadoPoint[];
  height?: number;
  summary?: string;
  valueFormatter?: ChartValueFormatter;
  downsideLabel?: string;
  upsideLabel?: string;
}

/** Two-sided deterministic sensitivity impacts, ordered as supplied. */
export function TornadoChart({
  data,
  height = Math.max(220, data.length * 38 + 54),
  summary,
  valueFormatter = formatMoney,
  downsideLabel = "Downside",
  upsideLabel = "Upside",
}: TornadoChartProps) {
  if (data.length === 0) return <EmptyChart summary="No sensitivity results available." />;
  const widest = data.reduce((current, point) =>
    Math.max(Math.abs(point.downside), Math.abs(point.upside)) >
    Math.max(Math.abs(current.downside), Math.abs(current.upside))
      ? point
      : current,
  );
  const accessibleSummary =
    summary ??
    `${data.length} two-sided sensitivities. ${widest.label} has the largest absolute impact, ` +
      `from ${valueFormatter(widest.downside)} to ${valueFormatter(widest.upside)}.`;

  return (
    <ChartFrame summary={accessibleSummary} height={height}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          layout="vertical"
          margin={{ top: 8, right: 16, bottom: 4, left: 4 }}
          barGap={2}
        >
          <CartesianGrid stroke={COLORS.grid} strokeDasharray="2 4" horizontal={false} />
          <XAxis
            type="number"
            tick={AXIS_TICK}
            tickFormatter={valueFormatter}
            tickLine={false}
            axisLine={{ stroke: COLORS.grid }}
          />
          <YAxis
            type="category"
            dataKey="label"
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={false}
            width={118}
          />
          <ReferenceLine x={0} stroke="#aebbc6" />
          <Tooltip
            cursor={{ fill: "#f7f9fb" }}
            contentStyle={TOOLTIP_STYLE}
            formatter={(value, name) => [valueFormatter(Number(value)), name]}
          />
          <Legend wrapperStyle={{ color: COLORS.subtle, fontSize: 10, paddingTop: 8 }} />
          <Bar
            dataKey="downside"
            name={downsideLabel}
            fill={COLORS.rose}
            radius={[4, 0, 0, 4]}
            minPointSize={2}
            isAnimationActive={false}
          />
          <Bar
            dataKey="upside"
            name={upsideLabel}
            fill={COLORS.cyan}
            radius={[0, 4, 4, 0]}
            minPointSize={2}
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export interface RateCurveMarker {
  referenceRate: number;
  clientRate: number;
  label?: string;
}

export interface RateResponseCurveProps {
  data: readonly RateCurvePoint[];
  lowerInflectionRate: number;
  upperInflectionRate: number;
  current: RateCurveMarker;
  scenario: RateCurveMarker;
  height?: number;
  summary?: string;
}

/** Piecewise rate-response output with explicit inflection and scenario markers. */
export function RateResponseCurve({
  data,
  lowerInflectionRate,
  upperInflectionRate,
  current,
  scenario,
  height = 285,
  summary,
}: RateResponseCurveProps) {
  if (data.length === 0) return <EmptyChart summary="No rate-response curve available." />;
  const currentLabel = current.label ?? "Current";
  const scenarioLabel = scenario.label ?? "Scenario";
  const accessibleSummary =
    summary ??
    `Piecewise client-rate response across ${data.length} reference-rate points. ` +
      `Inflections are ${formatRate(lowerInflectionRate)} and ${formatRate(upperInflectionRate)}. ` +
      `${currentLabel}: ${formatRate(current.referenceRate)} reference and ${formatRate(current.clientRate)} client. ` +
      `${scenarioLabel}: ${formatRate(scenario.referenceRate)} reference and ${formatRate(scenario.clientRate)} client.`;

  return (
    <ChartFrame summary={accessibleSummary} height={height}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 16, right: 18, bottom: 10, left: 6 }}>
          <CartesianGrid stroke={COLORS.grid} strokeDasharray="2 4" />
          <XAxis
            type="number"
            dataKey="referenceRate"
            domain={["dataMin", "dataMax"]}
            tick={AXIS_TICK}
            tickFormatter={formatRate}
            tickLine={false}
            axisLine={{ stroke: COLORS.grid }}
          />
          <YAxis
            tick={AXIS_TICK}
            tickFormatter={formatRate}
            tickLine={false}
            axisLine={false}
            width={48}
            domain={["auto", "auto"]}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            formatter={(value) => [formatRate(Number(value)), "Client rate"]}
            labelFormatter={(value) => `Reference ${formatRate(Number(value))}`}
          />
          <ReferenceLine
            x={lowerInflectionRate}
            stroke={COLORS.amber}
            strokeDasharray="3 3"
            label={{ value: "Lower inflection", fill: COLORS.amber, fontSize: 9, position: "insideTopLeft" }}
          />
          <ReferenceLine
            x={upperInflectionRate}
            stroke={COLORS.amber}
            strokeDasharray="3 3"
            label={{ value: "Upper inflection", fill: COLORS.amber, fontSize: 9, position: "insideTopRight" }}
          />
          <Line
            type="linear"
            dataKey="clientRate"
            name="Client rate"
            stroke={COLORS.navy}
            strokeWidth={2.5}
            dot={false}
            activeDot={{ r: 3 }}
            isAnimationActive={false}
          />
          <ReferenceDot
            x={current.referenceRate}
            y={current.clientRate}
            r={4}
            fill={COLORS.cyan}
            stroke="#fff"
            strokeWidth={2}
            label={{ value: currentLabel, fill: COLORS.cyan, fontSize: 10, position: "top" }}
          />
          <ReferenceDot
            x={scenario.referenceRate}
            y={scenario.clientRate}
            r={4}
            fill={COLORS.rose}
            stroke="#fff"
            strokeWidth={2}
            label={{ value: scenarioLabel, fill: COLORS.rose, fontSize: 10, position: "bottom" }}
          />
        </LineChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export interface SparklinePoint {
  label: ChartPeriod;
  value: number;
}

export interface SparklineProps {
  data: readonly SparklinePoint[];
  label: string;
  color?: string;
  height?: number;
  valueFormatter?: ChartValueFormatter;
}

/** Compact, label-free trend line with an accessible first-to-last summary. */
export function Sparkline({
  data,
  label,
  color = COLORS.cyan,
  height = 42,
  valueFormatter = formatNumber,
}: SparklineProps) {
  if (data.length === 0) return <EmptyChart summary={`${label}: no data available.`} small />;
  const first = data[0]!;
  const last = data[data.length - 1]!;
  const summary =
    `${label} across ${periodCountLabel(data.length)}, from ${valueFormatter(first.value)} ` +
    `in ${formatPeriod(first.label)} to ${valueFormatter(last.value)} in ${formatPeriod(last.label)}.`;

  return (
    <ChartFrame summary={summary} height={height} small>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 3, right: 2, bottom: 3, left: 2 }}>
          <Line
            type="monotone"
            dataKey="value"
            stroke={color}
            strokeWidth={2}
            dot={false}
            activeDot={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export const MonthlyNiiChart = NiiComparisonChart;
export const BacktestRateChart = BacktestChart;
export const RateResponseCurveChart = RateResponseCurve;
