'use client';

import type { Heatmap } from '@analytics/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { EASE, gsap, motionSafe } from '@/lib/gsap';
import { SEQUENTIAL_BLUE, heatColor, type ThemeMode } from '@/lib/viz-tokens';
import { fmt } from './chartSetup';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

export interface SessionHeatmapProps {
  heatmap: Heatmap;
  mode: ThemeMode;
}

/**
 * Day-of-week × hour-of-day density grid.
 *
 * Built from CSS grid rather than Chart.js: a 168-cell matrix needs no scales, no
 * axes, and no canvas, and as real DOM every cell is individually focusable and
 * screen-reader addressable — which a canvas heatmap never is.
 *
 * **One hue, light→dark.** Magnitude is sequential, so it gets a single-hue ramp. A
 * rainbow scale would imply the hues mean different *kinds* of thing rather than
 * more and less of one thing, and the eye cannot order hues by magnitude anyway.
 *
 * The API always returns all 168 cells, zero-filled. That matters here: a sparse
 * response would let the grid pull later cells into earlier slots, so 3am Tuesday
 * would render where 4am Tuesday belongs, silently.
 */
export function SessionHeatmap({ heatmap, mode }: SessionHeatmapProps) {
  const [hovered, setHovered] = useState<{ dow: number; hour: number } | null>(null);

  // Indexed for O(1) lookup instead of scanning 168 cells per render.
  const grid = useMemo(() => {
    const byCell = new Map<number, number>();
    for (const cell of heatmap.cells) byCell.set(cell.dow * 24 + cell.hour, cell.value);
    return byCell;
  }, [heatmap.cells]);

  const hoveredValue = hovered ? (grid.get(hovered.dow * 24 + hovered.hour) ?? 0) : null;

  /**
   * The grid resolves itself, cell by cell, on first render.
   *
   * GSAP's `stagger.grid` is the reason this is worth doing rather than fussy: given the
   * matrix dimensions it computes each cell's delay from its distance to an origin, so
   * the cascade sweeps diagonally out of Sunday midnight and follows the grid's real
   * shape. A per-cell `transition-delay` computed by index would sweep in reading order,
   * row by row, which looks like a list loading rather than a field filling in.
   *
   * `amount` caps the whole sequence at 0.7s no matter how many cells there are, so the
   * 168 here never turn into a wait.
   */
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return motionSafe(() => {
      const cells = gridRef.current?.querySelectorAll('[data-heat-cell]');
      if (!cells?.length) return;

      gsap.fromTo(
        cells,
        { opacity: 0, scale: 0.4 },
        {
          opacity: 1,
          scale: 1,
          duration: 0.4,
          ease: EASE.outQuart,
          stagger: { grid: [7, 24], from: 'start', amount: 0.7 },
          // Both properties are also written by React — `transform` for the hover
          // scale, and the cell needs to end up at its natural opacity. Clearing them
          // on completion hands the cells back so a later hover is not fighting a
          // leftover inline transform from the tween.
          clearProps: 'opacity,transform',
        },
      );
    });
    // Mount only. The cells re-colour on every filter change, and replaying a
    // 168-cell cascade each time a date range moves would make the panel unreadable
    // for the first second after every interaction.
  }, []);

  return (
    <div className="flex h-full flex-col">
      <div className="scroll-x min-h-0 flex-1">
        <div ref={gridRef} style={{ minWidth: 560 }}>
          {/* Hour ruler. Every third hour is labelled — 24 labels would collide. */}
          <div
            className="mb-1 grid gap-[2px] pl-9"
            style={{ gridTemplateColumns: 'repeat(24, minmax(0, 1fr))' }}
          >
            {HOURS.map((hour) => (
              <div
                key={hour}
                className="text-center text-[9px]"
                style={{ color: 'var(--text-muted)' }}
              >
                {hour % 3 === 0 ? String(hour).padStart(2, '0') : ''}
              </div>
            ))}
          </div>

          {DAY_LABELS.map((label, dow) => (
            <div key={label} className="mb-[2px] flex items-center gap-1">
              <div
                className="w-8 shrink-0 text-right text-[10px]"
                style={{ color: 'var(--text-secondary)' }}
              >
                {label}
              </div>
              <div
                className="grid flex-1 gap-[2px]"
                style={{ gridTemplateColumns: 'repeat(24, minmax(0, 1fr))' }}
              >
                {HOURS.map((hour) => {
                  const value = grid.get(dow * 24 + hour) ?? 0;
                  const isHovered = hovered?.dow === dow && hovered?.hour === hour;
                  return (
                    <div
                      key={hour}
                      data-heat-cell=""
                      // The cell is the hit target and it is the full cell, not a
                      // pinpoint inside it.
                      onMouseEnter={() => setHovered({ dow, hour })}
                      onMouseLeave={() => setHovered(null)}
                      onFocus={() => setHovered({ dow, hour })}
                      onBlur={() => setHovered(null)}
                      tabIndex={0}
                      role="img"
                      aria-label={`${label} ${String(hour).padStart(2, '0')}:00 — ${fmt.number(value)} sessions`}
                      className="rounded-[3px] transition-transform"
                      style={{
                        background: heatColor(value, heatmap.max, mode),
                        height: 18,
                        // Scale rather than an outline, so the highlight cannot be
                        // mistaken for a data-carrying border.
                        transform: isHovered ? 'scale(1.18)' : 'none',
                        zIndex: isHovered ? 1 : 0,
                        position: 'relative',
                      }}
                    />
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-4">
        {/* Scale legend — mandatory for a continuous colour encoding. */}
        <div className="flex items-center gap-1.5">
          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
            0
          </span>
          <div className="flex gap-[2px]" aria-hidden="true">
            {SEQUENTIAL_BLUE.filter((_, i) => i % 2 === 0).map((color) => (
              <span
                key={color}
                className="block h-2.5 w-3 rounded-[2px]"
                style={{ background: color }}
              />
            ))}
          </div>
          <span className="tabular text-[10px]" style={{ color: 'var(--text-muted)' }}>
            {fmt.number(heatmap.max)}
          </span>
        </div>

        {/* Live readout — the value is visible on hover without a floating tooltip. */}
        <div
          className="tabular text-[11px]"
          style={{ color: hovered ? 'var(--text-primary)' : 'var(--text-muted)' }}
          aria-live="polite"
        >
          {hovered
            ? `${DAY_LABELS[hovered.dow]} ${String(hovered.hour).padStart(2, '0')}:00 — ${fmt.number(hoveredValue ?? 0)} sessions`
            : 'Hover a cell for its value'}
        </div>
      </div>
    </div>
  );
}

/** Table twin: one row per day, one column per 4-hour block, to stay readable. */
export function heatmapTableRows(heatmap: Heatmap): (string | number)[][] {
  const byCell = new Map<number, number>();
  for (const cell of heatmap.cells) byCell.set(cell.dow * 24 + cell.hour, cell.value);

  return DAY_LABELS.map((label, dow) => {
    const blocks = [0, 4, 8, 12, 16, 20].map((start) => {
      let sum = 0;
      for (let hour = start; hour < start + 4; hour++) {
        sum += byCell.get(dow * 24 + hour) ?? 0;
      }
      return sum;
    });
    return [label, ...blocks];
  });
}

export const HEATMAP_TABLE_COLUMNS = [
  { header: 'Day' },
  { header: '00–04', align: 'right' as const },
  { header: '04–08', align: 'right' as const },
  { header: '08–12', align: 'right' as const },
  { header: '12–16', align: 'right' as const },
  { header: '16–20', align: 'right' as const },
  { header: '20–24', align: 'right' as const },
];
