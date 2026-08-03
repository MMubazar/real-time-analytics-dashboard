'use client';

import { METRIC_META } from '@analytics/shared';
import type { Breakdown } from '@analytics/shared';
import { useMemo } from 'react';
import { Doughnut } from 'react-chartjs-2';
import { ALL_PAIRS_SERIES_CAP, CHROME, SERIES, type ThemeMode } from '@/lib/viz-tokens';
import { ensureChartsRegistered, fmt } from './chartSetup';

ensureChartsRegistered();

export interface DevicePieChartProps {
  breakdown: Breakdown;
  mode: ThemeMode;
}

/**
 * Part-to-whole doughnut.
 *
 * **Capped at three segments, and that cap is a measured limit, not a style
 * preference.** In a pie any slice may be compared with any other, so the palette
 * has to clear the colour-separation floors across *all* pairs rather than only
 * adjacent ones. Only the first three categorical slots do: the fourth puts yellow
 * beside orange, which fails outright. Anything past three folds into "Other".
 *
 * This is also why the region breakdown next to it is a horizontal bar — six
 * regions cannot be safely coloured as six slices, and a bar compares close values
 * better than angles do anyway.
 *
 * Percentages are labelled directly beneath the chart, not left to the tooltip.
 * That is the relief the light-mode contrast warning on the aqua slot requires, and
 * it means a value is never reachable only by hovering.
 */
export function DevicePieChart({ breakdown, mode }: DevicePieChartProps) {
  const c = CHROME[mode];
  const palette = SERIES[mode];
  const format = METRIC_META[breakdown.metric]?.format ?? 'number';

  // Fold the tail so the segment count can never exceed the validated cap.
  const slices = useMemo(() => {
    if (breakdown.slices.length <= ALL_PAIRS_SERIES_CAP) return breakdown.slices;

    const head = breakdown.slices.slice(0, ALL_PAIRS_SERIES_CAP - 1);
    const tail = breakdown.slices.slice(ALL_PAIRS_SERIES_CAP - 1);
    return [
      ...head,
      {
        key: 'other',
        label: `Other (${tail.length})`,
        value: tail.reduce((sum, slice) => sum + slice.value, 0),
        sharePct: tail.reduce((sum, slice) => sum + slice.sharePct, 0),
      },
    ];
  }, [breakdown.slices]);

  const data = useMemo(
    () => ({
      labels: slices.map((slice) => slice.label),
      datasets: [
        {
          data: slices.map((slice) => slice.value),
          backgroundColor: slices.map((_, i) => palette[i % palette.length] as string),
          // A surface-coloured ring separates the segments. This is the 2px gap
          // rule, not a border drawn around the marks — the "border" is the
          // background showing through.
          borderColor: c.surface,
          borderWidth: 2,
          hoverBorderColor: c.surface,
          hoverBorderWidth: 2,
          hoverOffset: 4,
        },
      ],
    }),
    [slices, palette, c.surface],
  );

  const options = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      // A doughnut rather than a full pie: the hole gives the eye a reference edge
      // and makes arc lengths easier to compare than wedge areas.
      cutout: '58%',
      animation: { duration: 220 },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: mode === 'light' ? '#ffffff' : '#2c2c2a',
          titleColor: c.textPrimary,
          bodyColor: c.textSecondary,
          borderColor: c.border,
          borderWidth: 1,
          padding: 10,
          cornerRadius: 8,
          callbacks: {
            label: (item: { parsed: number; dataIndex: number }) => {
              const slice = slices[item.dataIndex];
              const value = fmt.byFormat(item.parsed, format);
              return slice ? `${value} · ${slice.sharePct.toFixed(1)}%` : value;
            },
          },
        },
      },
    }),
    [c, mode, format, slices],
  );

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">
        <Doughnut
          data={data}
          options={options}
          aria-label={`${METRIC_META[breakdown.metric]?.label ?? breakdown.metric} by ${breakdown.dimension}`}
        />
      </div>

      {/* Direct labels: identity carried by a swatch + text, never colour alone. */}
      <ul className="mt-3 flex flex-wrap justify-center gap-x-4 gap-y-1.5">
        {slices.map((slice, index) => (
          <li key={slice.key} className="flex items-center gap-1.5 text-[11px]">
            <span
              aria-hidden="true"
              className="inline-block size-2 shrink-0 rounded-full"
              style={{ background: palette[index % palette.length] }}
            />
            <span style={{ color: 'var(--text-secondary)' }}>{slice.label}</span>
            <span
              className="tabular font-medium"
              style={{ color: 'var(--text-primary)' }}
            >
              {slice.sharePct.toFixed(1)}%
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function pieTableRows(breakdown: Breakdown): (string | number)[][] {
  const format = METRIC_META[breakdown.metric]?.format ?? 'number';
  return breakdown.slices.map((slice) => [
    slice.label,
    format === 'currency' ? fmt.currency(slice.value) : slice.value,
    `${slice.sharePct.toFixed(1)}%`,
  ]);
}
