'use client';

import { MetricKey } from '@analytics/shared';
import { useEffect, useRef, useState } from 'react';
import { EASE, gsap, motionSafe } from '@/lib/gsap';
import { useAppSelector } from '@/store/hooks';
import { fmt } from '../charts/chartSetup';

/**
 * How many ticks of history the tape holds. At the simulator's two-second cadence
 * that is a little under two minutes — long enough to see a shape, short enough that
 * every bar on screen is still describing "now".
 */
const BAR_COUNT = 48;

/** Bar width plus gap, in px. The tape slides by exactly this much per tick. */
const BAR_WIDTH = 3;
const BAR_GAP = 2;
const PITCH = BAR_WIDTH + BAR_GAP;

/**
 * Which deltas count as "an event".
 *
 * Only the count metrics. `pendingDeltas` also carries revenue, which is a currency
 * amount — summing it in would mean one $400 order outweighs four hundred pageviews
 * and the tape would be plotting money while claiming to plot activity.
 */
const EVENT_KEYS = [
  MetricKey.PAGEVIEWS,
  MetricKey.SESSIONS,
  MetricKey.ORDERS,
  MetricKey.USERS,
] as const;

/**
 * The live tape.
 *
 * One bar per `metrics:tick`, newest at the right, height proportional to how many
 * events arrived in that tick. It is the one piece of chrome on this dashboard that
 * is genuinely about the product's defining property: the numbers move on their own.
 * A static header cannot say that, and a spinning icon would say it while carrying no
 * information — this carries real throughput, and its shape is readable.
 *
 * Mechanically it is a scrolling tape, not a redrawn chart. Each tick appends a
 * sample, drops the oldest, and GSAP slides the whole strip left by one bar pitch
 * while the newest bar grows into place. Because the shift is a transform and the
 * heights are `scaleY`, a tick costs one composited frame and no layout — which
 * matters when it repeats every two seconds for as long as the tab is open.
 *
 * The reader is not asked to interpret the shape alone: the count for the latest tick
 * is printed beside it, and the whole strip carries an `aria-label` that says the same
 * thing in words.
 */
export function LiveRibbon() {
  const lastTickAt = useAppSelector((state) => state.realtime.lastTickAt);
  const pendingDeltas = useAppSelector((state) => state.realtime.pendingDeltas);
  const status = useAppSelector((state) => state.realtime.status);

  const [samples, setSamples] = useState<number[]>([]);
  const stripRef = useRef<HTMLDivElement>(null);

  /**
   * Read through a ref rather than depending on the value.
   *
   * The effect below must run once per tick — that is what `lastTickAt` marks. If
   * `pendingDeltas` were a dependency the effect would also fire when a refetch
   * clears it, appending a phantom sample for a tick that never happened. Both
   * fields are written by the same `tickReceived` reducer, so by the time the effect
   * runs this ref already holds the matching totals.
   */
  const deltasRef = useRef(pendingDeltas);
  deltasRef.current = pendingDeltas;

  /**
   * `pendingDeltas` is cumulative since the last refetch, so a single tick's worth is
   * the difference from the previous reading.
   */
  const runningTotal = useRef(0);

  useEffect(() => {
    if (!lastTickAt) return;

    const total = EVENT_KEYS.reduce((sum, key) => sum + (deltasRef.current[key] ?? 0), 0);
    // A drop means the accumulator was just cleared by a refetch, in which case the
    // whole of the new total belongs to this tick. Without this the sample would go
    // negative and the bar would invert.
    const sample = total >= runningTotal.current ? total - runningTotal.current : total;
    runningTotal.current = total;

    setSamples((previous) => [...previous, sample].slice(-BAR_COUNT));
  }, [lastTickAt]);

  // Scaled against the tallest bar on screen, not an all-time maximum: the tape is a
  // window on the last two minutes, and a quiet spell after a spike should still show
  // its own texture rather than flattening to nothing.
  const peak = Math.max(1, ...samples);
  const latest = samples.at(-1) ?? 0;
  const isLive = status === 'connected';

  /**
   * Always exactly `BAR_COUNT` slots, with the unfilled history padded at the left.
   *
   * Rendering only the samples collected so far was the obvious thing and it looked
   * broken: for the first minute and a half the tape was a short clump of bars at the
   * left of an otherwise empty box, with the specular sweep passing over the blank part.
   * Padding keeps the instrument full-width from the first paint, so it reads as a tape
   * with history yet to arrive rather than as a component that failed to load.
   *
   * It also fixes the direction. New samples land at the right and older ones march
   * left, which is what the strip's leftward slide is depicting — with a left-aligned
   * partial tape the bars were growing rightward while the animation slid them left.
   *
   * `null` means "no reading for this slot", and it renders at the same low rest height
   * as an idle tape rather than as a zero-event tick. The two are different claims.
   */
  const slots: (number | null)[] = [
    ...Array.from({ length: Math.max(0, BAR_COUNT - samples.length) }, () => null),
    ...samples,
  ];

  useEffect(() => {
    if (samples.length === 0) return;

    return motionSafe(() => {
      const strip = stripRef.current;
      if (!strip) return;

      // The strip slides one pitch left, which is exactly the distance every bar
      // moved when the array shifted. That equivalence is what makes it read as one
      // continuous tape rather than as forty-eight bars all changing height at once.
      gsap.fromTo(
        strip,
        { x: PITCH },
        { x: 0, duration: 0.5, ease: EASE.outQuart, overwrite: 'auto' },
      );

      /**
       * The newest bar grows into place.
       *
       * The tween targets the *slot*, not the bar inside it. The bar already carries
       * a `scaleY` written by React to encode its value, and animating that same
       * property here would overwrite the value with whatever the tween ended on —
       * every new bar would arrive at full height regardless of how many events it
       * represents. Two nested transforms multiply, so the slot can own the arrival
       * and the bar can own the number without either one clobbering the other.
       */
      const newestSlot = strip.lastElementChild;
      if (newestSlot) {
        gsap.fromTo(
          newestSlot,
          { scaleY: 0.04, opacity: 0.35 },
          {
            scaleY: 1,
            opacity: 1,
            duration: 0.45,
            ease: EASE.overshoot,
            transformOrigin: 'bottom center',
            overwrite: 'auto',
          },
        );
      }
    });
  }, [samples]);

  return (
    <div className="flex items-center gap-2.5">
      <div
        className="relative overflow-hidden"
        style={{ width: BAR_COUNT * PITCH, height: 24 }}
        role="img"
        aria-label={
          isLive
            ? `Live event tape. ${fmt.number(latest)} events in the last two seconds.`
            : 'Live event tape. Not connected.'
        }
      >
        {/* Baseline, so an empty or idle tape still reads as an instrument at rest
            rather than as a broken element. */}
        <span
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-px"
          style={{ background: 'var(--border)' }}
        />

        <div
          ref={stripRef}
          className="flex h-full items-end"
          style={{ gap: BAR_GAP }}
          aria-hidden="true"
        >
          {/*
            Keyed by index, and the slot count never changes — which is what lets GSAP
            animate `strip.lastElementChild` every tick and know it is holding the same
            DOM node. Keying by value would remount the row on each tick and the arrival
            tween would be attached to an element React was about to throw away.
          */}
          {slots.map((sample, index) => (
            <span
              key={index}
              className="ribbon-slot"
              style={{ width: BAR_WIDTH, height: '100%' }}
            >
              <span
                className={`ribbon-bar ${
                  sample === null || !isLive ? 'ribbon-bar--idle' : ''
                }`}
                style={{
                  // A floor of 6% so a zero-event tick is still a visible mark. An
                  // absent bar and a bar of zero mean different things, and the
                  // reader should be able to tell which they are looking at.
                  transform: `scaleY(${
                    sample === null ? 0.06 : Math.max(0.06, sample / peak)
                  })`,
                }}
              />
            </span>
          ))}
        </div>

        {isLive ? <span aria-hidden="true" className="ribbon-sweep" /> : null}
      </div>

      {/* The numeric readout. The tape shows the shape; this says the value. */}
      <span
        className="tabular hidden shrink-0 text-[10px] xl:inline"
        style={{ color: 'var(--text-muted)' }}
      >
        {isLive ? `${fmt.number(latest)} evt/tick` : 'no signal'}
      </span>
    </div>
  );
}
