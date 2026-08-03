'use client';

import { NotificationSeverity } from '@analytics/shared';
import type { NotificationSeverity as Severity } from '@analytics/shared';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useRef } from 'react';
import { EASE, gsap, motionSafe } from '@/lib/gsap';
import {
  badgePop,
  fadeRise,
  popover,
  slideIndicator,
  staggerContainerTight,
} from '@/lib/motion';
import { STATUS } from '@/lib/viz-tokens';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import {
  notificationsCleared,
  notificationsMarkedRead,
} from '@/store/slices/realtimeSlice';
import { notificationsToggled } from '@/store/slices/uiSlice';

/**
 * Severity styling.
 *
 * Each entry pairs a reserved status colour with a glyph. The glyph is not
 * decoration: on the light surface `warning` and `serious` sit below 3:1 contrast by
 * design, so the icon plus the text label is what carries the meaning. Colour alone
 * never does.
 */
const SEVERITY: Record<Severity, { color: string; icon: string; label: string }> = {
  [NotificationSeverity.INFO]: { color: 'var(--text-muted)', icon: 'ℹ', label: 'Info' },
  [NotificationSeverity.SUCCESS]: { color: STATUS.good, icon: '✓', label: 'Success' },
  [NotificationSeverity.WARNING]: { color: STATUS.warning, icon: '!', label: 'Warning' },
  [NotificationSeverity.CRITICAL]: {
    color: STATUS.critical,
    icon: '✕',
    label: 'Critical',
  },
};

export function NotificationBell() {
  const dispatch = useAppDispatch();
  const open = useAppSelector((state) => state.ui.notificationsOpen);
  const notifications = useAppSelector((state) => state.realtime.notifications);
  const unread = useAppSelector((state) => state.realtime.unreadCount);
  const containerRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        dispatch(notificationsToggled(false));
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dispatch(notificationsToggled(false));
    };

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, dispatch]);

  /**
   * The bell rings when something arrives.
   *
   * Compared against the previous count rather than triggered on any change, so
   * clearing the list or marking it read does not ring it — those are the reader's own
   * actions, and they already know what they did. Only an unprompted arrival earns
   * movement, which is the whole reason this animation is worth having: it is the
   * dashboard telling the reader about something they did not ask for.
   *
   * Initialised to the current length so a notification already in the store at mount
   * does not ring on every navigation.
   */
  const lastCount = useRef(notifications.length);

  useEffect(() => {
    const arrived = notifications.length > lastCount.current;
    lastCount.current = notifications.length;
    if (!arrived) return;

    return motionSafe(() => {
      const bell = bellRef.current;
      if (!bell) return;
      // Two decaying swings rather than a shake loop. A repeating shake reads as an
      // error state; a single settle reads as a notification.
      gsap
        .timeline()
        .to(bell, { rotate: -16, duration: 0.09, ease: EASE.outQuart })
        .to(bell, { rotate: 12, duration: 0.11 })
        .to(bell, { rotate: -5, duration: 0.09 })
        .to(bell, { rotate: 0, duration: 0.14, ease: EASE.outQuart });
    });
  }, [notifications.length]);

  const toggle = () => {
    const next = !open;
    dispatch(notificationsToggled(next));
    // Opening the panel is what marks them read — that is the moment they were
    // actually seen.
    if (next && unread > 0) dispatch(notificationsMarkedRead());
  };

  return (
    <div ref={containerRef} className="relative">
      <motion.button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-label={
          unread > 0 ? `Notifications, ${unread} unread` : 'Notifications, none unread'
        }
        whileHover={{ y: -1 }}
        whileTap={{ scale: 0.94 }}
        transition={slideIndicator}
        className="relative grid size-7 place-items-center rounded-md text-[12px] transition-colors hover:bg-[var(--surface-hover)]"
        style={{ color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
      >
        <span ref={bellRef} aria-hidden="true" className="block leading-none">
          🔔
        </span>

        {/*
          Keyed on the count, so an increment re-runs the spring — the badge pops again
          when a second notification lands rather than silently changing its digit.
        */}
        <AnimatePresence initial={false}>
          {unread > 0 ? (
            <motion.span
              key={unread}
              variants={badgePop}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="tabular absolute -top-1.5 -right-1.5 grid min-w-4 place-items-center rounded-full px-1 text-[9px] font-bold text-white"
              style={{ background: STATUS.critical }}
              aria-hidden="true"
            >
              {unread > 9 ? '9+' : unread}
            </motion.span>
          ) : null}
        </AnimatePresence>
      </motion.button>

      <AnimatePresence>
        {open ? (
          <motion.div
            variants={popover}
            initial="hidden"
            animate="visible"
            exit="exit"
            // The panel grows out of the button that opened it. Without the origin it
            // scales from its own centre, which on a panel anchored to the top right
            // looks like it drifted in from the side.
            style={{ transformOrigin: 'top right', background: 'var(--surface-raised)' }}
            className="card absolute right-0 z-40 mt-1.5 w-80 overflow-hidden"
            role="region"
            aria-label="Notifications"
          >
            <header
              className="flex items-center justify-between border-b px-3 py-2"
              style={{ borderColor: 'var(--border)' }}
            >
              <span
                className="text-[12px] font-semibold"
                style={{ color: 'var(--text-primary)' }}
              >
                Notifications
              </span>
              {notifications.length > 0 ? (
                <button
                  type="button"
                  onClick={() => dispatch(notificationsCleared())}
                  className="text-[10px] underline-offset-2 hover:underline"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Clear all
                </button>
              ) : null}
            </header>

            {notifications.length === 0 ? (
              <p
                className="px-3 py-6 text-center text-[11px]"
                style={{ color: 'var(--text-muted)' }}
              >
                No notifications yet. Large orders and threshold alerts appear here.
              </p>
            ) : (
              <motion.ul
                className="max-h-80 overflow-y-auto"
                variants={staggerContainerTight}
                initial="hidden"
                animate="visible"
              >
                {notifications.map((notification) => {
                  const severity = SEVERITY[notification.severity];
                  return (
                    <motion.li
                      key={notification.id}
                      variants={fadeRise}
                      className="flex gap-2 border-b px-3 py-2.5 last:border-b-0"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      <span
                        className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full text-[9px] font-bold text-white"
                        style={{ background: severity.color }}
                        // The visible label below already names the severity, so the
                        // glyph itself is redundant to assistive tech.
                        aria-hidden="true"
                      >
                        {severity.icon}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span
                            className="truncate text-[12px] font-medium"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            {notification.title}
                          </span>
                          <time
                            className="tabular shrink-0 text-[10px]"
                            style={{ color: 'var(--text-muted)' }}
                            dateTime={notification.at}
                          >
                            {new Date(notification.at).toLocaleTimeString('en-US', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </time>
                        </div>
                        <p
                          className="text-[11px]"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          <span className="sr-only">{severity.label}: </span>
                          {notification.message}
                        </p>
                      </div>
                    </motion.li>
                  );
                })}
              </motion.ul>
            )}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
