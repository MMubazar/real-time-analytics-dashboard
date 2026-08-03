/**
 * Visualization tokens.
 *
 * Every colour here was checked with the palette validator rather than chosen by
 * eye, and the recorded results below are why each set is the size it is:
 *
 *  - **Categorical, adjacent pairs** (lines, bars, stacked): slots 1–2 pass with a
 *    worst-case CVD ΔE of 24.7 light / 26.8 dark.
 *  - **Categorical, all pairs** (pie/doughnut, where any slice may be compared with
 *    any other): only the first THREE slots clear the floors — 9.2 light / 9.4 dark.
 *    That is why the device doughnut has three segments and the region breakdown is
 *    a horizontal bar instead of a six-slice pie. A fourth slot would put yellow
 *    beside orange, which fails all-pairs outright.
 *  - **Ordinal ramp** (funnel stages, which are genuinely ordered): one hue, monotone
 *    lightness, and the light end clears the surface at 2.06:1.
 *  - **Sequential ramp** (heatmap magnitude): one hue, light→dark.
 *
 * On the light surface `#1baf7a` sits at 2.74:1, below the 3:1 bar. That is a WARN,
 * not a pass, and it obligates relief — so the doughnut ships visible percentage
 * labels and every chart has a table view. Do not "fix" it by darkening the hue in
 * isolation; the set was validated as a set.
 */

export type ThemeMode = 'light' | 'dark';

/** Chart surfaces the palette was validated against. */
export const SURFACE = {
  light: '#fcfcfb',
  dark: '#1a1a19',
} as const;

/**
 * Categorical series colours, in fixed order.
 *
 * Order is the CVD-safety mechanism, not decoration. Assign by entity — series 1 is
 * always slot 1 — and never by current rank, or filtering a series out would
 * repaint the survivors and betray a reader who learned "revenue is blue".
 */
export const SERIES: Record<ThemeMode, readonly string[]> = {
  light: ['#2a78d6', '#eb6834', '#1baf7a'],
  dark: ['#3987e5', '#d95926', '#199e70'],
};

/** Hard cap for any chart where every pair may be compared (pie, scatter). */
export const ALL_PAIRS_SERIES_CAP = 3;

/** Single-hue ramp for continuous magnitude — the heatmap. */
export const SEQUENTIAL_BLUE = [
  '#cde2fb',
  '#b7d3f6',
  '#9ec5f4',
  '#86b6ef',
  '#6da7ec',
  '#5598e7',
  '#3987e5',
  '#2a78d6',
  '#256abf',
  '#1c5cab',
  '#184f95',
  '#104281',
  '#0d366b',
] as const;

/**
 * Ordinal ramp for the funnel: four ordered stages, one hue.
 *
 * The light ramp starts at step 250 and the dark one ends at step 600, which are
 * the limits at which the end nearest the surface still clears 2:1.
 */
export const FUNNEL_RAMP: Record<ThemeMode, readonly string[]> = {
  light: ['#86b6ef', '#5598e7', '#2a78d6', '#184f95'],
  dark: ['#cde2fb', '#9ec5f4', '#6da7ec', '#3987e5'],
};

/**
 * Status colours — reserved. Never reused as "series 4", and never the sole carrier
 * of meaning: each is paired with an icon or a label.
 */
export const STATUS = {
  good: '#0ca30c',
  warning: '#fab219',
  serious: '#ec835a',
  critical: '#d03b3b',
} as const;

/** Chart chrome and ink. */
export const CHROME: Record<
  ThemeMode,
  {
    surface: string;
    plane: string;
    textPrimary: string;
    textSecondary: string;
    muted: string;
    grid: string;
    baseline: string;
    deltaGood: string;
    deltaBad: string;
    border: string;
  }
> = {
  light: {
    surface: '#fcfcfb',
    plane: '#f9f9f7',
    textPrimary: '#0b0b0b',
    textSecondary: '#52514e',
    muted: '#898781',
    grid: '#e1e0d9',
    baseline: '#c3c2b7',
    // The darker green is the text-contrast step; the series green would fail as
    // small text on the light surface.
    deltaGood: '#006300',
    deltaBad: '#d03b3b',
    border: 'rgba(11,11,11,0.10)',
  },
  dark: {
    surface: '#1a1a19',
    plane: '#0d0d0d',
    textPrimary: '#ffffff',
    textSecondary: '#c3c2b7',
    muted: '#898781',
    grid: '#2c2c2a',
    baseline: '#383835',
    deltaGood: '#0ca30c',
    deltaBad: '#e66767',
    border: 'rgba(255,255,255,0.10)',
  },
};

/**
 * The previous-period comparison line.
 *
 * Deliberately a neutral gray rather than a second categorical hue: "the same
 * metric, earlier" is not a different entity, and giving it slot 2 would make the
 * reader hunt for a second thing being measured.
 */
export const COMPARISON_COLOR: Record<ThemeMode, string> = {
  light: '#898781',
  dark: '#898781',
};

/** Mark geometry, from the mark specs: thin lines, small markers, real gaps. */
export const MARKS = {
  lineWidth: 2,
  pointRadius: 0,
  pointHoverRadius: 5,
  /** Surface-coloured ring so overlapping markers stay separable. */
  pointHoverBorderWidth: 2,
  /** Rounded data-end on bars, anchored to the baseline. */
  barRadius: 4,
  /** 2px surface gap between adjacent fills — a gap, never a border. */
  barGap: 2,
  gridLineWidth: 1,
  areaFillAlpha: 0.14,
} as const;

/** Applies an alpha to a hex colour, for area fills. */
export function withAlpha(hex: string, alpha: number): string {
  const value = hex.replace('#', '');
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Colour for a heatmap cell, given its share of the maximum.
 *
 * Zero maps to the surface rather than the ramp's lightest step, so an hour with no
 * sessions reads as genuinely empty instead of as a small value.
 */
export function heatColor(value: number, max: number, mode: ThemeMode): string {
  if (value <= 0 || max <= 0) return mode === 'light' ? '#f4f3ef' : '#232322';
  // Square-rooted so the low end of a long-tailed distribution stays visible; a
  // linear scale would collapse most cells into the palest step.
  const ratio = Math.sqrt(Math.min(1, value / max));
  const index = Math.min(
    SEQUENTIAL_BLUE.length - 1,
    Math.max(0, Math.round(ratio * (SEQUENTIAL_BLUE.length - 1))),
  );
  return SEQUENTIAL_BLUE[index] as string;
}

/**
 * Ink that stays legible on top of a heatmap cell.
 *
 * Past the ramp's midpoint the fill is dark enough that dark text disappears, so the
 * label flips to white. Without this the busiest cells — the ones people actually
 * look at — become unreadable.
 */
export function heatTextColor(value: number, max: number): string {
  if (max <= 0) return '#898781';
  return Math.sqrt(value / max) > 0.55 ? '#ffffff' : '#0b0b0b';
}
