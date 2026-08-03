'use client';

import { METRIC_META } from '@analytics/shared';
import type { Breakdown } from '@analytics/shared';
import { useMemo } from 'react';
import { Bar } from 'react-chartjs-2';
import type { TooltipItem } from 'chart.js';
import { CHROME, MARKS, SERIES, type ThemeMode } from '@/lib/viz-tokens';
import { ensureChartsRegistered, fmt } from './chartSetup';

ensureChartsRegistered();

export interface BreakdownBarChartProps {
  breakdown: Breakdown;
  mode: ThemeMode;
}

/**
 * Horizontal bar for a one-metric, one-dimension breakdown.
 *
 * **Every bar is the same colour.** Colouring each bar darker-where-bigger is a
 * value-ramp on nominal categories: it double-encodes bar length as hue, burns the
 * only free channel on information the bar already shows, and spans the lightness
 * band so the palette checks fail by construction. Regions have no natural order,
 * so one series means one colour.
 *
 * Horizontal rather than vertical because the category labels are words — "North
 * America", "Middle East". On a vertical axis those either rotate 45° or collide;
 * horizontally they read straight and get as much room as they need.
 */
export function BreakdownBarChart({ breakdown, mode }: BreakdownBarChartProps) {
  const c = CHROME[mode];
  const color = SERIES[mode][0] as string;
  const format = METRIC_META[breakdown.metric]?.format ?? 'number';

  const data = useMemo(
    () => ({
      labels: breakdown.slices.map((slice) => slice.label),
      datasets: [
        {
          label: METRIC_META[breakdown.metric]?.label ?? breakdown.metric,
          data: breakdown.slices.map((slice) => slice.value),
          backgroundColor: color,
          borderWidth: 0,
          // Rounded at the value end only; the baseline end stays square.
          borderRadius: {
            topLeft: 0,
            bottomLeft: 0,
            topRight: MARKS.barRadius,
            bottomRight: MARKS.barRadius,
          },
          borderSkipped: false as const,
          categoryPercentage: 0.78,
          barPercentage: 0.88,
          maxBarThickness: 22,
        },
      ],
    }),
    [breakdown, color],
  );

  const options = useMemo(
    () => ({
      indexAxis: 'y' as const,
      responsive: true,
      maintainAspectRatio: false,
      // Per-bar hover, and the hit area spans the full row rather than the bar.
      interaction: { mode: 'nearest' as const, intersect: false, axis: 'y' as const },
      animation: { duration: 220 },
      layout: { padding: { right: 12 } },
      scales: {
        x: {
          beginAtZero: true,
          border: { display: false },
          grid: { color: c.grid, lineWidth: MARKS.gridLineWidth, drawTicks: false },
          ticks: {
            color: c.muted,
            font: { size: 11 },
            maxTicksLimit: 5,
            callback: (value: string | number) =>
              format === 'currency'
                ? `$${fmt.compact(Number(value))}`
                : fmt.compact(Number(value)),
          },
        },
        y: {
          border: { color: c.baseline, width: 1 },
          grid: { display: false },
          ticks: {
            color: c.textSecondary,
            font: { size: 11 },
            crossAlign: 'far' as const,
          },
        },
      },
      plugins: {
        // One series, so no legend — the card title names the metric.
        legend: { display: false },
        tooltip: {
          backgroundColor: mode === 'light' ? '#ffffff' : '#2c2c2a',
          titleColor: c.textPrimary,
          bodyColor: c.textSecondary,
          borderColor: c.border,
          borderWidth: 1,
          padding: 10,
          cornerRadius: 8,
          displayColors: false,
          callbacks: {
            label: (item: TooltipItem<'bar'>) => {
              const slice = breakdown.slices[item.dataIndex];
              // `parsed.x` is nullable in Chart.js's types — a gap in the data is
              // legitimate, so it is coerced rather than asserted non-null.
              const value = fmt.byFormat(item.parsed.x ?? 0, format);
              return slice
                ? `${value}  ·  ${slice.sharePct.toFixed(1)}% of total`
                : value;
            },
          },
        },
      },
    }),
    [c, mode, format, breakdown.slices],
  );

  return (
    <Bar
      data={data}
      options={options}
      aria-label={`${METRIC_META[breakdown.metric]?.label ?? breakdown.metric} by ${breakdown.dimension}`}
    />
  );
}

export function breakdownTableRows(breakdown: Breakdown): (string | number)[][] {
  const format = METRIC_META[breakdown.metric]?.format ?? 'number';
  return breakdown.slices.map((slice) => [
    slice.label,
    format === 'currency' ? fmt.currency(slice.value) : slice.value,
    `${slice.sharePct.toFixed(1)}%`,
  ]);
}
