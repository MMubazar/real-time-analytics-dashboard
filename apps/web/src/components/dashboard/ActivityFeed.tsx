'use client';

import { EVENT_LABELS, EventType } from '@analytics/shared';
import type { ActivityItem } from '@analytics/shared';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useRef } from 'react';
import { EASE, gsap, motionSafe } from '@/lib/gsap';
import { STATUS } from '@/lib/viz-tokens';
import { useAppSelector } from '@/store/hooks';
import { AnimatedFigure } from '../motion/AnimatedFigure';
import { fmt } from '../charts/chartSetup';

/**
 * Colour per event type.
 *
 * Purchase uses the reserved `good` status colour because it genuinely means "a good
 * thing happened" — this is a state, not a series identity. The rest use neutral ink
 * so a busy feed does not turn into a colour chart, and every row carries a text
 * label regardless, so colour is never the only signal.
 */
const EVENT_ACCENT: Partial<Record<EventType, string>> = {
  [EventType.PURCHASE]: STATUS.good,
  [EventType.CHECKOUT_START]: STATUS.warning,
  [EventType.SIGNUP]: STATUS.serious,
};

const ROW_HEIGHT = 52;

/**
 * Live activity feed.
 *
 * Virtualized with `@tanstack/react-virtual`: the feed holds up to 100 items and
 * receives a new one every couple of seconds, so rendering every row would mean
 * React reconciling the whole list on each push. Virtualization keeps the DOM to the
 * ~8 rows actually visible, which is what makes a continuously-updating list cheap.
 */
export function ActivityFeed() {
  const items = useAppSelector((state) => state.realtime.activity);
  const status = useAppSelector((state) => state.realtime.status);
  const activeVisitors = useAppSelector((state) => state.realtime.activeVisitors);
  const scrollRef = useRef<HTMLDivElement>(null);

  /**
   * Which rows have already played their arrival.
   *
   * Load-bearing, and the reason the animation is not simply `initial`/`animate` on
   * each row. The list is virtualized, so scrolling unmounts a row and remounts it on
   * the way back — a mount-triggered animation would replay for every row the reader
   * scrolls past, turning a scroll into a cascade of things sliding in. An id is added
   * here the first time it is seen and never animates again.
   *
   * A `Set` in a ref rather than state: writing to it must not re-render, and it is
   * scoped to the component instance rather than the module so a remount of the whole
   * feed correctly starts fresh.
   */
  const animated = useRef(new Set<string>());

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    // Renders a few rows beyond the viewport so a fast scroll does not reveal gaps.
    overscan: 6,
  });

  const isLive = status === 'connected';

  return (
    <section
      className="card flex h-full flex-col overflow-hidden"
      aria-labelledby="activity-title"
    >
      <header
        className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-3"
        style={{ borderColor: 'var(--border)' }}
      >
        <div className="flex items-center gap-2">
          <span
            className={`live-dot ${isLive ? 'live-dot--on' : ''}`}
            style={
              !isLive ? { background: 'var(--text-muted)', boxShadow: 'none' } : undefined
            }
            aria-hidden="true"
          />
          <h3
            id="activity-title"
            className="text-[13px] font-semibold"
            style={{
              color: 'var(--text-primary)',
              fontFamily: 'var(--font-display)',
              letterSpacing: '-0.01em',
            }}
          >
            Live activity
          </h3>
        </div>

        {isLive ? (
          <span className="tabular text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {/*
              Counted rather than swapped. The visitor count moves on its own every two
              seconds, and a figure that ticks toward its new value tells the reader it
              is live data — which is the whole claim this panel is making.
            */}
            <AnimatedFigure
              value={activeVisitors}
              format={(value) => fmt.number(Math.round(value))}
              duration={0.5}
            />{' '}
            active now
          </span>
        ) : (
          <span className="tabular text-[11px]" style={{ color: 'var(--text-muted)' }}>
            reconnecting…
          </span>
        )}
      </header>

      {items.length === 0 ? (
        <div
          className="flex flex-1 items-center justify-center px-6 text-center text-[12px]"
          style={{ color: 'var(--text-muted)' }}
        >
          {isLive
            ? 'Waiting for events…'
            : 'Not connected. Live events will appear once the socket reconnects.'}
        </div>
      ) : (
        // `min-h-0` is load-bearing. A flex child defaults to `min-height: auto`,
        // which sizes it to its content — and that content is the virtualizer's
        // 5,200px spacer. Without it `overflow-y-auto` never engages: the panel grows
        // to fit all 100 rows and stretches the whole page instead of scrolling.
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
          {/* Spacer sized to the full list so the scrollbar reflects real length. */}
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {virtualizer.getVirtualItems().map((virtualRow) => {
              const item = items[virtualRow.index];
              if (!item) return null;
              return (
                <div
                  key={item.id}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: virtualRow.size,
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                >
                  <ActivityRow
                    item={item}
                    animated={animated.current}
                    // Only the first screenful gets a stagger. On the initial backfill
                    // that reads as the feed filling in; for a single live arrival at
                    // index 0 the delay is zero, so it appears the instant it lands.
                    delay={Math.min(virtualRow.index, 7) * 0.035}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

function ActivityRow({
  item,
  animated,
  delay,
}: {
  item: ActivityItem;
  animated: Set<string>;
  delay: number;
}) {
  const accent = EVENT_ACCENT[item.type] ?? 'var(--text-muted)';
  const rowRef = useRef<HTMLDivElement>(null);
  const flashRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (animated.has(item.id)) return;
    animated.add(item.id);

    return motionSafe(() => {
      const row = rowRef.current;
      if (!row) return;

      const timeline = gsap.timeline({ delay });
      // Slides in from the left edge it arrived at, not from nowhere.
      timeline.fromTo(
        row,
        { opacity: 0, x: -12 },
        { opacity: 1, x: 0, duration: 0.4, ease: EASE.outQuart },
      );
      // The highlight decays over a longer beat than the slide, so a row that has just
      // landed is still identifiable a moment after it stopped moving — which is what
      // makes "what just happened?" answerable on a feed that never stops.
      if (flashRef.current) {
        timeline.fromTo(
          flashRef.current,
          { opacity: 0.9 },
          { opacity: 0, duration: 1.1, ease: 'none' },
          0,
        );
      }
    });
  }, [item.id, animated, delay]);

  return (
    <div
      ref={rowRef}
      className="relative flex items-start gap-2.5 border-b px-4 py-2.5"
      style={{ borderColor: 'var(--border)' }}
    >
      <span
        ref={flashRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          opacity: 0,
          background: `linear-gradient(90deg, color-mix(in srgb, ${accent} 16%, transparent), transparent)`,
        }}
      />
      <span
        aria-hidden="true"
        className="relative mt-1.5 inline-block size-1.5 shrink-0 rounded-full"
        style={{ background: accent }}
      />
      <div className="relative min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          {/* The type is always spelled out, so the accent dot is redundant rather
              than load-bearing. */}
          <span
            className="truncate text-[12px] font-medium"
            style={{ color: 'var(--text-primary)' }}
          >
            {EVENT_LABELS[item.type]}
          </span>
          <time
            className="tabular shrink-0 text-[10px]"
            style={{ color: 'var(--text-muted)' }}
            dateTime={item.at}
          >
            {relativeTime(item.at)}
          </time>
        </div>
        <p className="truncate text-[11px]" style={{ color: 'var(--text-secondary)' }}>
          {item.summary}
        </p>
      </div>
    </div>
  );
}

/** Compact relative time. Falls back to a date past a week. */
function relativeTime(iso: string): string {
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 10) return 'now';
  if (seconds < 60) return `${Math.floor(seconds)}s ago`;
  const minutes = seconds / 60;
  if (minutes < 60) return `${Math.floor(minutes)}m ago`;
  const hours = minutes / 60;
  if (hours < 24) return `${Math.floor(hours)}h ago`;
  const days = hours / 24;
  if (days < 7) return `${Math.floor(days)}d ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
