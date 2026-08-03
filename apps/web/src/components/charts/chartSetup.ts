import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  Filler,
  Legend,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  DoughnutController,
  TimeScale,
  Tooltip,
  type ChartOptions,
  type TooltipItem,
} from 'chart.js';
import 'chartjs-adapter-date-fns';
import { CHROME, MARKS, type ThemeMode } from '@/lib/viz-tokens';

/**
 * Chart.js registration.
 *
 * Components are registered individually rather than via `Chart.register(...registerables)`
 * because the barrel pulls in every controller — radar, polar area, bubble, scatter —
 * and none of them are used here. Registering only what is needed keeps roughly
 * 40% of Chart.js out of the client bundle.
 *
 * Guarded so repeated imports across lazily-loaded chart components do not
 * re-register on every mount.
 */
let registered = false;

export function ensureChartsRegistered(): void {
  if (registered) return;
  Chart.register(
    LineController,
    BarController,
    DoughnutController,
    CategoryScale,
    LinearScale,
    TimeScale,
    PointElement,
    LineElement,
    BarElement,
    ArcElement,
    Filler,
    Tooltip,
    Legend,
  );
  registered = true;
}

/** Number formatting used by axes, tooltips, and tables alike. */
export const fmt = {
  currency(value: number): string {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: value >= 1000 ? 0 : 2,
    }).format(value);
  },

  /** Compact axis labels: 12400 → "12.4k". Full precision stays in the tooltip. */
  compact(value: number): string {
    return new Intl.NumberFormat('en-US', {
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(value);
  },

  number(value: number): string {
    return new Intl.NumberFormat('en-US').format(value);
  },

  percent(value: number): string {
    return `${value.toFixed(1)}%`;
  },

  duration(seconds: number): string {
    if (seconds < 60) return `${Math.round(seconds)}s`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ${Math.round(seconds % 60)}s`;
    return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  },

  byFormat(
    value: number,
    format: 'currency' | 'number' | 'percent' | 'duration',
  ): string {
    switch (format) {
      case 'currency':
        return fmt.currency(value);
      case 'percent':
        return fmt.percent(value);
      case 'duration':
        return fmt.duration(value);
      default:
        return fmt.number(value);
    }
  },
};

/** Signed percentage for a delta badge. */
export function fmtDelta(changePct: number | null): string {
  if (changePct === null) return '—';
  const sign = changePct > 0 ? '+' : '';
  return `${sign}${changePct.toFixed(1)}%`;
}

export interface AxisFormatOptions {
  yFormat?: 'currency' | 'number' | 'percent' | 'duration';
  /** Bucket size, so the time axis picks a sensible tick unit. */
  timeUnit?: 'hour' | 'day' | 'week' | 'month';
}

/**
 * Shared chart options.
 *
 * Encodes the mark specs so no individual chart has to restate them:
 *
 *  - Hairline gridlines on the value axis only. Vertical gridlines on a time axis
 *    add noise without helping anyone read a value.
 *  - Solid grid and axis rules, never dashed — dashing reads as "projection" or
 *    "threshold" when it is only a grid.
 *  - Legend on top-left, using point markers rather than filled boxes.
 *  - `maintainAspectRatio: false` so the container controls height. Chart.js's
 *    default aspect ratio ignores the card and reliably clips the x-axis band.
 */
export function baseOptions(
  mode: ThemeMode,
  options: AxisFormatOptions = {},
): ChartOptions<'line' | 'bar'> {
  const c = CHROME[mode];
  const yFormat = options.yFormat ?? 'number';

  return {
    responsive: true,
    maintainAspectRatio: false,
    // Nearest-point in the x direction with intersect off: hovering anywhere in the
    // column shows that bucket, so the hit target is the full column height rather
    // than a 2px line.
    interaction: { mode: 'index', intersect: false, axis: 'x' },
    animation: { duration: 220 },
    layout: { padding: { top: 4, right: 8, bottom: 0, left: 0 } },

    scales: {
      x: {
        type: 'time',
        time: {
          unit: options.timeUnit ?? 'day',
          tooltipFormat: options.timeUnit === 'hour' ? 'MMM d, HH:mm' : 'MMM d, yyyy',
          displayFormats: {
            hour: 'HH:mm',
            day: 'MMM d',
            week: 'MMM d',
            month: 'MMM yyyy',
          },
        },
        border: { color: c.baseline, width: 1 },
        grid: { display: false },
        ticks: {
          color: c.muted,
          font: { size: 11 },
          maxRotation: 0,
          autoSkipPadding: 16,
        },
      },
      y: {
        beginAtZero: true,
        border: { display: false },
        grid: {
          color: c.grid,
          lineWidth: MARKS.gridLineWidth,
          // Solid, and the zero line is not singled out — `beginAtZero` already
          // anchors the baseline.
          drawTicks: false,
        },
        ticks: {
          color: c.muted,
          font: { size: 11 },
          padding: 8,
          maxTicksLimit: 6,
          callback(value) {
            const n = Number(value);
            if (yFormat === 'currency') return `$${fmt.compact(n)}`;
            if (yFormat === 'percent') return `${n}%`;
            return fmt.compact(n);
          },
        },
      },
    },

    plugins: {
      legend: {
        display: true,
        position: 'top',
        align: 'start',
        labels: {
          color: c.textSecondary,
          usePointStyle: true,
          pointStyle: 'circle',
          boxWidth: 8,
          boxHeight: 8,
          padding: 16,
          font: { size: 12 },
        },
      },
      tooltip: {
        backgroundColor: mode === 'light' ? '#ffffff' : '#2c2c2a',
        titleColor: c.textPrimary,
        bodyColor: c.textSecondary,
        borderColor: c.border,
        borderWidth: 1,
        padding: 10,
        cornerRadius: 8,
        displayColors: true,
        usePointStyle: true,
        titleFont: { size: 12, weight: 600 },
        bodyFont: { size: 12 },
        callbacks: {
          label(item: TooltipItem<'line' | 'bar'>) {
            const value = item.parsed.y ?? 0;
            return `  ${item.dataset.label ?? ''}: ${fmt.byFormat(value, yFormat)}`;
          },
        },
      },
    },
  };
}

/** Line dataset with the standard mark geometry. */
export function lineDataset(
  label: string,
  data: { x: number; y: number }[],
  color: string,
  options: { fill?: string | false; dashed?: boolean; mode: ThemeMode } = {
    mode: 'light',
  },
) {
  return {
    label,
    data,
    borderColor: color,
    borderWidth: MARKS.lineWidth,
    // Hidden until hover, then a marker with a surface-coloured ring so two
    // overlapping series stay separable without drawing borders on the marks.
    pointRadius: MARKS.pointRadius,
    pointHoverRadius: MARKS.pointHoverRadius,
    pointHoverBackgroundColor: color,
    pointHoverBorderColor: CHROME[options.mode].surface,
    pointHoverBorderWidth: MARKS.pointHoverBorderWidth,
    pointHitRadius: 24,
    // Very light smoothing: enough to avoid a jagged look, not enough to invent
    // curvature the data does not have.
    tension: 0.25,
    fill: options.fill ?? false,
    backgroundColor: options.fill ? options.fill : undefined,
    ...(options.dashed ? { borderDash: [5, 4] } : {}),
  };
}

/** Bar dataset: rounded data-end anchored to the baseline, real gaps between bars. */
export function barDataset(
  label: string,
  data: { x: number; y: number }[],
  color: string,
) {
  return {
    label,
    data,
    backgroundColor: color,
    borderWidth: 0,
    // Only the far end is rounded; the baseline end stays square so the bar reads
    // as anchored rather than floating.
    borderRadius: {
      topLeft: MARKS.barRadius,
      topRight: MARKS.barRadius,
      bottomLeft: 0,
      bottomRight: 0,
    },
    borderSkipped: false as const,
    // Produces the 2px surface gap between adjacent bars.
    categoryPercentage: 0.72,
    barPercentage: 0.86,
    maxBarThickness: 44,
  };
}
