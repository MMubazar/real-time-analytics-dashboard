'use client';

import { METRIC_META } from '@analytics/shared';
import type { MetricKey, TimeSeries } from '@analytics/shared';
import { useMemo } from 'react';
import { Chart } from 'react-chartjs-2';
import type { ChartData } from 'chart.js';
import {
  COMPARISON_COLOR,
  MARKS,
  SERIES,
  withAlpha,
  type ThemeMode,
} from '@/lib/viz-tokens';
import {
  baseOptions,
  barDataset,
  ensureChartsRegistered,
  fmt,
  lineDataset,
} from './chartSetup';

ensureChartsRegistered();

export interface TimeSeriesChartProps {
  series: TimeSeries;
  /** Which metrics to draw. Must share a unit — see the one-axis note below. */
  metrics: readonly MetricKey[];
  mode: ThemeMode;
  variant?: 'line' | 'area' | 'bar';
  /** Overlay the previous period as a neutral dashed line. */
  showComparison?: boolean;
}

/**
 * Line / area / bar chart over time.
 *
 * **One axis, always.** Every metric passed in is plotted against a single y-scale,
 * and the component does not offer a second one. A dual-axis chart lets the two
 * scales be aligned arbitrarily, which invents a correlation the data does not
 * contain — it is the single most misleading thing a dashboard can do. Metrics of
 * different units therefore go in separate charts: revenue (currency) and orders
 * (count) are two cards, not one card with two axes.
 *
 * The previous period is drawn in neutral gray, not a second categorical hue,
 * because "the same metric, earlier" is not a different entity. Giving it slot 2
 * would make the reader look for a second thing being measured.
 */
export function TimeSeriesChart(props: TimeSeriesChartProps) {
  const { series, metrics, mode, variant = 'line', showComparison = false } = props;

  const timeUnit = series.granularity;
  const palette = SERIES[mode];

  // The unit is taken from the first metric: they must agree, which is the
  // component's contract, and the axis formatter needs exactly one answer.
  const yFormat = METRIC_META[metrics[0] as MetricKey]?.format ?? 'number';

  const data = useMemo<ChartData<'line' | 'bar'>>(() => {
    const datasets = metrics.map((metric, index) => {
      const color = palette[index % palette.length] as string;
      const points = series.points.map((point) => ({
        x: new Date(point.t).getTime(),
        y: point.values[metric] ?? 0,
      }));
      const label = METRIC_META[metric]?.label ?? metric;

      if (variant === 'bar') {
        return { ...barDataset(label, points, color), type: 'bar' as const };
      }

      return {
        ...lineDataset(label, points, color, {
          mode,
          // A light fill under a single series reads as volume; under three it
          // becomes mud, so fills are reserved for the one-series area case.
          fill: variant === 'area' && metrics.length === 1 ? 'origin' : false,
        }),
        ...(variant === 'area' && metrics.length === 1
          ? { backgroundColor: withAlpha(color, MARKS.areaFillAlpha) }
          : {}),
        type: 'line' as const,
      };
    });

    if (showComparison && series.previousPoints.length > 0 && metrics[0]) {
      const metric = metrics[0];
      // Aligned by index, not by timestamp: the previous period's dates differ, and
      // plotting them on their own x-values would push the comparison off-chart.
      // Index alignment is what makes "day 1 vs day 1" comparable.
      const points = series.previousPoints.map((point, index) => ({
        x: new Date(series.points[index]?.t ?? point.t).getTime(),
        y: point.values[metric] ?? 0,
      }));

      datasets.push({
        ...lineDataset('Previous period', points, COMPARISON_COLOR[mode], {
          mode,
          dashed: true,
        }),
        type: 'line' as const,
      });
    }

    return { datasets } as ChartData<'line' | 'bar'>;
  }, [series, metrics, palette, variant, showComparison, mode]);

  const options = useMemo(() => {
    const base = baseOptions(mode, { yFormat, timeUnit });
    return {
      ...base,
      plugins: {
        ...base.plugins,
        legend: {
          ...base.plugins?.legend,
          // A single series needs no legend box: the card title already names it,
          // and a one-item legend is pure chrome.
          display: metrics.length > 1 || showComparison,
        },
      },
    };
  }, [mode, yFormat, timeUnit, metrics.length, showComparison]);

  return (
    <Chart
      type={variant === 'bar' ? 'bar' : 'line'}
      data={data}
      options={options}
      aria-label={`${metrics.map((m) => METRIC_META[m]?.label ?? m).join(', ')} over time`}
    />
  );
}

/** Table twin rows for a time series. */
export function timeSeriesTableRows(
  series: TimeSeries,
  metrics: readonly MetricKey[],
): (string | number)[][] {
  return series.points.map((point) => [
    new Date(point.t).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      ...(series.granularity === 'hour' ? { hour: '2-digit', minute: '2-digit' } : {}),
    }),
    ...metrics.map((metric) => {
      const value = point.values[metric] ?? 0;
      const format = METRIC_META[metric]?.format ?? 'number';
      return format === 'currency' ? fmt.currency(value) : value;
    }),
  ]);
}
