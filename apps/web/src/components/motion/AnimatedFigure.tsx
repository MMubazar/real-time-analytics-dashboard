'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { tweenNumber } from '@/lib/gsap';

export interface AnimatedFigureProps {
  value: number;
  /** Applied to every intermediate value, so the readout is never unformatted. */
  format: (value: number) => string;
  className?: string;
  style?: CSSProperties;
  /** Seconds. Longer for a headline figure, shorter for a badge. */
  duration?: number;
}

/**
 * A number that travels to its new value instead of jumping.
 *
 * The point is not decoration. On a live dashboard a figure changes without the
 * reader touching anything, and an instant swap gives no signal that it happened —
 * you look away, look back, and the number is simply different. A 700ms count
 * carries the change itself: something moved, and by roughly this much.
 *
 * Two things it deliberately does not do:
 *
 *  - **It does not animate on mount.** The first render is the real formatted value,
 *    so a server-rendered figure hydrates to identical text and the first paint is
 *    the actual number rather than a zero counting up. Counting up from nothing on
 *    load is the tell of a chart library demo, and it means that for half a second
 *    the page is showing figures that are not true.
 *  - **It does not tween on every render.** The effect is keyed on `value`, so the
 *    two-second `metrics:tick` re-render is inert unless the figure genuinely moved.
 *
 * `format` is applied per frame rather than once at the end, so a currency figure
 * counts through `$1,204`, `$1,219`, `$1,235` — the reader never sees a raw float.
 */
export function AnimatedFigure({
  value,
  format,
  className,
  style,
  duration = 0.7,
}: AnimatedFigureProps) {
  const [display, setDisplay] = useState(value);
  // The value the last tween aimed at — the starting point for the next one, which
  // is not the same as `display` if a tween is interrupted mid-flight.
  const settled = useRef(value);

  useEffect(() => {
    if (settled.current === value) return;

    const kill = tweenNumber(
      settled.current,
      value,
      (next) => setDisplay(next),
      duration,
    );
    settled.current = value;
    return kill;
  }, [value, duration]);

  return (
    <span className={className} style={style}>
      {format(display)}
    </span>
  );
}
