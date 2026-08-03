'use client';

import { motion } from 'framer-motion';
import type { ConversionFunnel } from '@analytics/shared';
import { EASE_OUT_EXPO } from '@/lib/motion';
import { FUNNEL_RAMP, type ThemeMode } from '@/lib/viz-tokens';
import { AnimatedFigure } from '../motion/AnimatedFigure';
import { fmt } from './chartSetup';

export interface ConversionFunnelChartProps {
  funnel: ConversionFunnel;
  mode: ThemeMode;
}

/** Below this width a label cannot sit inside the bar without being clipped. */
const INSIDE_LABEL_MIN_PCT = 22;

/**
 * Conversion funnel.
 *
 * **The ordinal ramp, not categorical colours.** Funnel stages are genuinely
 * ordered — pageview precedes purchase — so a single-hue ramp that darkens with
 * depth encodes that order. Four categorical hues would imply four unrelated
 * categories and waste the palette's identity channel on something the vertical
 * position already says.
 *
 * Bars are scaled against the *entry* stage rather than each stage's predecessor,
 * so the taper is proportional to the whole funnel and the shape is readable at a
 * glance.
 *
 * A label only renders inside its bar when it actually fits; below that it moves
 * outside. A label clipped by a narrow bar — or worse, cropped mid-character by
 * `overflow: hidden` — is the most common way a funnel chart ships broken.
 */
export function ConversionFunnelChart({ funnel, mode }: ConversionFunnelChartProps) {
  const ramp = FUNNEL_RAMP[mode];
  const entry = funnel.stages[0]?.sessions ?? 0;

  return (
    <div className="flex h-full flex-col justify-center gap-2.5">
      {funnel.stages.map((stage, index) => {
        const widthPct = entry > 0 ? (stage.sessions / entry) * 100 : 0;
        const fitsInside = widthPct >= INSIDE_LABEL_MIN_PCT;
        const color = ramp[Math.min(index, ramp.length - 1)] as string;

        return (
          <div key={stage.stage}>
            <div className="mb-1 flex items-baseline justify-between gap-2">
              <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                {stage.label}
              </span>
              <span
                className="tabular text-[11px]"
                style={{ color: 'var(--text-muted)' }}
              >
                {index === 0
                  ? `${fmt.percent(100)} of visitors`
                  : `${fmt.percent(stage.conversionFromPrevPct)} of previous · −${fmt.number(stage.dropOff)}`}
              </span>
            </div>

            <div
              className="relative h-7 w-full overflow-hidden rounded"
              style={{ background: 'var(--surface-hover)' }}
            >
              {/*
                Each stage grows from the entry point, staggered top to bottom, so the
                taper draws itself in the direction the funnel is read. A funnel is a
                sequence — that is the whole reason it gets an ordinal colour ramp rather
                than categorical hues — and the entry animation is the one chance to
                state that ordering in the motion as well as in the colour.

                Framer owns the width rather than a CSS transition so the same tween
                covers both the initial draw and every later filter change; two
                mechanisms animating one property is how a bar ends up jumping on the
                first change and easing on the rest.
              */}
              <motion.div
                className="flex h-full items-center rounded"
                initial={{ width: 0 }}
                animate={{ width: `${Math.max(widthPct, 0.5)}%` }}
                transition={{
                  duration: 0.75,
                  ease: EASE_OUT_EXPO,
                  delay: index * 0.08,
                }}
                style={{
                  background: color,
                  // Room for the label without letting it touch the bar's end.
                  paddingLeft: fitsInside ? 8 : 0,
                  paddingRight: fitsInside ? 8 : 0,
                }}
              >
                {fitsInside ? (
                  <span
                    className="tabular truncate text-[11px] font-semibold"
                    // Chosen against the ramp step, not fixed: the light ramp's
                    // first two steps are pale enough that white text vanishes.
                    style={{
                      color: index >= 2 || mode === 'dark' ? '#ffffff' : '#0b0b0b',
                    }}
                  >
                    {fmt.number(stage.sessions)} sessions
                  </span>
                ) : null}
              </motion.div>

              {/* Bar too narrow: the label goes outside rather than being clipped. */}
              {!fitsInside ? (
                <span
                  className="tabular absolute top-1/2 -translate-y-1/2 text-[11px] font-semibold"
                  style={{
                    left: `calc(${Math.max(widthPct, 0.5)}% + 8px)`,
                    color: 'var(--text-primary)',
                  }}
                >
                  {fmt.number(stage.sessions)} sessions
                </span>
              ) : null}
            </div>
          </div>
        );
      })}

      <div
        className="mt-1 flex items-baseline justify-between border-t pt-2.5"
        style={{ borderColor: 'var(--border)' }}
      >
        <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
          Overall conversion
        </span>
        <AnimatedFigure
          value={funnel.overallConversionPct}
          format={(value) => fmt.percent(value)}
          className="figure text-base"
          style={{ color: 'var(--text-primary)' }}
        />
      </div>
    </div>
  );
}

export function funnelTableRows(funnel: ConversionFunnel): (string | number)[][] {
  return funnel.stages.map((stage) => [
    stage.label,
    stage.sessions,
    `${stage.conversionFromPrevPct.toFixed(1)}%`,
    `${stage.conversionFromStartPct.toFixed(1)}%`,
    stage.dropOff,
  ]);
}

export const FUNNEL_TABLE_COLUMNS = [
  { header: 'Stage' },
  { header: 'Sessions', align: 'right' as const },
  { header: 'From previous', align: 'right' as const },
  { header: 'From entry', align: 'right' as const },
  { header: 'Drop-off', align: 'right' as const },
];
