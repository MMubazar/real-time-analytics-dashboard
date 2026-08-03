'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useRef } from 'react';
import type { MetricValue } from '@analytics/shared';
import { EASE, gsap, motionSafe } from '@/lib/gsap';
import { badgePop, tileHover, tileTransition } from '@/lib/motion';
import { CHROME, SERIES, type ThemeMode } from '@/lib/viz-tokens';
import { AnimatedFigure } from '../motion/AnimatedFigure';
import { fmt, fmtDelta } from '../charts/chartSetup';

/**
 * Two sizes, because eight equally-weighted numbers are not a hierarchy.
 *
 * `primary` is a full tile with a display-size figure and a sparkline. `compact` is a
 * strip cell: the same information minus the trend shape, at a size that says "context
 * for the four above" rather than "read me first".
 */
export type KpiVariant = 'primary' | 'compact';

export interface KpiCardProps {
  metric: MetricValue;
  sparkline?: number[];
  mode: ThemeMode;
  /** Live delta pushed since the last refetch, shown as a subtle hint. */
  pendingDelta?: number;
  variant?: KpiVariant;
}

/**
 * A single KPI.
 *
 * This is a stat tile, deliberately, not a one-bar chart: the story is one number,
 * and the sparkline is context rather than the subject.
 *
 * Three details that are easy to get wrong:
 *
 *  - **`changePct === null` renders "—", never "0%".** Null means there was no
 *    comparable previous period. Showing 0% would assert "flat", which is a
 *    different and false claim.
 *  - **Direction is read through `higherIsBetter`.** Bounce rate falling is good, so
 *    the colour follows the metric's own semantics rather than the sign of the
 *    number. And the arrow glyph carries the direction alongside the colour, so the
 *    meaning survives for a colourblind reader.
 *  - **The figure counts to a new value, but only when it changes.** See
 *    `AnimatedFigure`: no count-up on load, because for the duration of that count the
 *    page would be showing numbers that are not true.
 */
export function KpiCard({
  metric,
  sparkline,
  mode,
  pendingDelta,
  variant = 'primary',
}: KpiCardProps) {
  const c = CHROME[mode];
  const rising = metric.changePct !== null && metric.changePct > 0;
  const flat = metric.changePct === null || Math.abs(metric.changePct) < 0.05;

  const isGood = metric.higherIsBetter ? rising : !rising;
  const deltaColor = flat ? c.muted : isGood ? c.deltaGood : c.deltaBad;
  const arrow = flat ? '→' : rising ? '↑' : '↓';

  const compact = variant === 'compact';

  /**
   * A tint pulse when the figure moves.
   *
   * The counting number says "this changed" only to someone already looking at that
   * tile. Across an eight-tile row the flash is what draws the eye to *which* one
   * moved, and its colour says whether the move was good — using the same
   * `higherIsBetter` reading as the delta, so a falling bounce rate flashes green.
   *
   * It is a separate overlay element rather than a tween of the card's own background,
   * because that background is `var(--surface)` and GSAP cannot interpolate a custom
   * property — it would parse the literal string and give up.
   */
  const flashRef = useRef<HTMLSpanElement>(null);
  const lastValue = useRef(metric.value);

  useEffect(() => {
    if (lastValue.current === metric.value) return;
    lastValue.current = metric.value;

    return motionSafe(() => {
      const element = flashRef.current;
      if (!element) return;
      gsap.fromTo(
        element,
        { opacity: 0 },
        { opacity: 1, duration: 0.16, ease: EASE.outQuart, yoyo: true, repeat: 1 },
      );
    });
  }, [metric.value]);

  return (
    <motion.div
      // `h-full` so a tile fills its grid row: the four primary tiles sit on one row
      // and one metric with a longer label must not make its neighbour shorter.
      className={`card card-interactive relative h-full overflow-hidden ${
        compact ? 'flex items-center gap-2.5 px-3 py-2.5' : 'flex flex-col gap-2 p-4'
      }`}
      initial="rest"
      whileHover="hover"
      whileTap="press"
      variants={tileHover}
      transition={tileTransition}
    >
      <span
        ref={flashRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          opacity: 0,
          background: `color-mix(in srgb, ${
            flat ? c.muted : isGood ? c.deltaGood : c.deltaBad
          } 9%, transparent)`,
        }}
      />

      {compact ? (
        <>
          <span className="eyebrow relative truncate">{metric.label}</span>
          <AnimatedFigure
            value={metric.value}
            format={(value) => fmt.byFormat(value, metric.format)}
            className="figure relative ml-auto text-[15px] leading-none"
            style={{ color: 'var(--text-primary)' }}
          />
          {/*
            The strip has no room for "vs $1,000", so the comparison moves into the
            title. It is reinforcement, not the only copy of the information — the same
            metric appears with its full context on its detail section.
          */}
          <span
            className="tabular relative shrink-0 text-[10px] font-medium"
            style={{ color: deltaColor }}
            title={
              metric.previous !== null
                ? `Previous period: ${fmt.byFormat(metric.previous, metric.format)}`
                : 'No comparable previous period'
            }
          >
            <span aria-hidden="true">{arrow}</span> {fmtDelta(metric.changePct)}
          </span>
        </>
      ) : (
        <>
          <div className="relative flex items-start justify-between gap-2">
            <span className="eyebrow truncate">{metric.label}</span>

            {/*
              The badge springs in when live events start arriving and springs out when
              a refetch absorbs them. `AnimatePresence` is safe here — unlike the
              chart/table swap, nothing is hidden behind this element, so keeping it in
              the DOM for its 140ms exit costs nothing.
            */}
            <AnimatePresence initial={false}>
              {pendingDelta && pendingDelta > 0 ? (
                <motion.span
                  variants={badgePop}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  className="tabular shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                  style={{
                    background: 'color-mix(in srgb, var(--series-1) 12%, transparent)',
                    color: 'var(--text-secondary)',
                  }}
                  title="Received live since this figure was calculated"
                >
                  +{fmt.compact(pendingDelta)} live
                </motion.span>
              ) : null}
            </AnimatePresence>
          </div>

          {/* Proportional figures — tabular-nums makes a display-size number gappy. */}
          <AnimatedFigure
            value={metric.value}
            format={(value) => fmt.byFormat(value, metric.format)}
            className="figure relative text-[26px] leading-none"
            style={{ color: 'var(--text-primary)' }}
          />

          <div className="relative flex items-end justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span
                className="tabular text-[11px] font-medium"
                style={{ color: deltaColor }}
              >
                <span aria-hidden="true">{arrow}</span> {fmtDelta(metric.changePct)}
              </span>
              {metric.previous !== null ? (
                <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  vs {fmt.byFormat(metric.previous, metric.format)}
                </span>
              ) : (
                <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  no prior period
                </span>
              )}
            </div>

            {sparkline && sparkline.length > 1 ? (
              <Sparkline values={sparkline} color={SERIES[mode][0] as string} />
            ) : null}
          </div>
        </>
      )}
    </motion.div>
  );
}

/**
 * Inline sparkline.
 *
 * Hand-rolled SVG rather than a Chart.js instance: a canvas chart per KPI would mean
 * eight canvases with eight animation loops for eight decorative 56×22px traces.
 * This is one polyline with no axes, no ticks, and no interaction — the trend
 * shape only, with the real numbers in the chart below.
 *
 * The trace draws itself in on mount, which is the one animation on this tile that is
 * about the data rather than the interface: a line arriving left to right states that
 * the x-axis is time, in a chart far too small to carry an axis label.
 */
function Sparkline({ values, color }: { values: number[]; color: string }) {
  const width = 56;
  const height = 22;
  const max = Math.max(...values);
  const min = Math.min(...values);
  // A flat series would divide by zero; it renders as a centred straight line.
  const span = max - min || 1;

  const points = values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * width;
      const y = height - ((value - min) / span) * height;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const lineRef = useRef<SVGPolylineElement>(null);

  useEffect(() => {
    return motionSafe(() => {
      const line = lineRef.current;
      // `getTotalLength` is an SVG geometry API jsdom does not implement, and the
      // draw-on is pure decoration — so under test the line simply renders.
      if (!line || typeof line.getTotalLength !== 'function') return;

      const length = line.getTotalLength();
      if (!length) return;

      gsap.fromTo(
        line,
        { strokeDasharray: length, strokeDashoffset: length },
        {
          strokeDashoffset: 0,
          duration: 0.9,
          ease: EASE.outExpo,
          // Cleared on completion so a later refetch does not re-render a line that is
          // still wearing a dash pattern.
          clearProps: 'strokeDasharray,strokeDashoffset',
        },
      );
    });
    // Mount only, and the empty dependency list is the point: redrawing the trace on
    // every filter change would turn a one-off flourish into a twitch each time the
    // reader adjusts a date range.
  }, []);

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      // Decorative: the trend is also available as the full chart below, so this
      // is hidden from assistive technology rather than announced as a shape.
      aria-hidden="true"
      className="shrink-0 overflow-visible"
    >
      <polyline
        ref={lineRef}
        points={points}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
