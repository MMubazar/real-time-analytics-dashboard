'use client';

import dynamic from 'next/dynamic';
import type { ComponentProps } from 'react';

/**
 * Lazily-loaded chart components.
 *
 * Every chart is `next/dynamic` with `ssr: false`, for two reasons:
 *
 *  1. **Code splitting.** Chart.js is ~180kB. Pulling it into the shared bundle would
 *     make the login page pay for it. Split this way, it downloads when a chart
 *     first mounts, and the four canvas charts share one chunk.
 *  2. **Chart.js needs a real canvas.** It measures the DOM on construction, which
 *     does not exist during server rendering. Rendering it server-side produces a
 *     hydration mismatch and a blank canvas.
 *
 * The placeholder deliberately reserves the same height as the chart, so its arrival
 * does not shift the page.
 */

/**
 * Reserves the chart's exact height and shimmers while its chunk downloads.
 *
 * The shimmer is honest here in a way it would not be on a refetch: there is genuinely
 * nothing to show yet, because the code that draws the chart has not arrived. On a
 * refetch the previous render is held instead — see `.is-refetching`.
 */
function ChartPlaceholder({ height = 260 }: { height?: number }) {
  return (
    <div
      className="shimmer rounded-lg"
      style={{ height, background: 'var(--surface-hover)', opacity: 0.5 }}
      aria-hidden="true"
    />
  );
}

export const LazyTimeSeriesChart = dynamic(
  () => import('./TimeSeriesChart').then((m) => m.TimeSeriesChart),
  { ssr: false, loading: () => <ChartPlaceholder /> },
);

export const LazyBreakdownBarChart = dynamic(
  () => import('./BreakdownBarChart').then((m) => m.BreakdownBarChart),
  { ssr: false, loading: () => <ChartPlaceholder /> },
);

export const LazyDevicePieChart = dynamic(
  () => import('./DevicePieChart').then((m) => m.DevicePieChart),
  { ssr: false, loading: () => <ChartPlaceholder /> },
);

// The heatmap and funnel are plain DOM, so they carry no Chart.js weight — they are
// split only to keep the initial payload lean.
export const LazySessionHeatmap = dynamic(
  () => import('./SessionHeatmap').then((m) => m.SessionHeatmap),
  { ssr: false, loading: () => <ChartPlaceholder height={280} /> },
);

export const LazyConversionFunnelChart = dynamic(
  () => import('./ConversionFunnelChart').then((m) => m.ConversionFunnelChart),
  { ssr: false, loading: () => <ChartPlaceholder height={280} /> },
);

export type TimeSeriesChartProps = ComponentProps<typeof LazyTimeSeriesChart>;
