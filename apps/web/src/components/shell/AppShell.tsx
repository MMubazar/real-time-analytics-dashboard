'use client';

import { AnimatePresence, motion } from 'framer-motion';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import type { AuthenticatedUser } from '@analytics/shared';
import { DURATION, slideIndicator } from '@/lib/motion';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { loggedOut } from '@/store/slices/authSlice';
import { themeSet } from '@/store/slices/uiSlice';
import { useLogoutMutation } from '@/store/api/analyticsApi';
import { NotificationBell } from '../dashboard/NotificationBell';
import { BrandMark } from './BrandMark';
import { LiveRibbon } from './LiveRibbon';

const NAV = [
  { href: '/dashboard', label: 'Overview' },
  { href: '/dashboard/revenue', label: 'Revenue' },
  { href: '/dashboard/traffic', label: 'Traffic' },
  { href: '/dashboard/orders', label: 'Orders' },
  { href: '/dashboard/products', label: 'Products' },
  { href: '/dashboard/sessions', label: 'Sessions' },
] as const;

/**
 * Authenticated shell: nav, live tape, connection status, theme toggle, account.
 *
 * Also the auth gate. It waits for `initializing` to clear before deciding anything —
 * redirecting while the persisted session is still being read from localStorage would
 * bounce a signed-in user to the login page on every hard refresh.
 */
export interface AppShellProps {
  children: ReactNode;
  /**
   * User resolved during server rendering, when a valid auth cookie was present.
   *
   * Without this the shell cannot render server-side at all: session state lives in
   * `localStorage`, which the server has no access to, so `initializing` is true during
   * SSR and the "Restoring session…" branch below would replace every server-rendered
   * child. Supplying the user from the server means the first paint is the real
   * dashboard, and the client simply takes over once it has rehydrated.
   */
  initialUser?: AuthenticatedUser | null;
}

export function AppShell({ children, initialUser = null }: AppShellProps) {
  const dispatch = useAppDispatch();
  const router = useRouter();
  const pathname = usePathname();
  const [logout] = useLogoutMutation();

  const {
    user: clientUser,
    initializing,
    refreshToken,
  } = useAppSelector((state) => state.auth);
  // The client's own session wins once it exists; until then the server's answer
  // stands. They describe the same person — the server read the same token.
  const user = clientUser ?? initialUser;
  const theme = useAppSelector((state) => state.ui.theme);
  const status = useAppSelector((state) => state.realtime.status);

  useEffect(() => {
    // Only the client's own verdict may trigger a redirect. `initialUser` is a render
    // hint; if the cookie expired while the tab was closed, the client is the one that
    // discovers it.
    if (!initializing && !clientUser) router.replace('/login');
  }, [initializing, clientUser, router]);

  // Only show the restoring state when the server could not identify the user either.
  // With `initialUser` present there is a real dashboard to paint immediately.
  if (initializing && !initialUser) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3">
        {/* The mark's own growth sequence doubles as the loading indicator, so the
            wait shows the product rather than a generic spinner. */}
        <BrandMark size={26} animate />
        <span className="eyebrow">Restoring session</span>
      </div>
    );
  }

  // The effect above is already redirecting; rendering nothing avoids a flash of
  // the dashboard chrome for an unauthenticated visitor.
  if (!user) return null;

  const onLogout = async () => {
    // Revoke server-side first so the refresh token is genuinely dead, then clear
    // local state. Doing it in the other order would leave a live token behind if
    // the request failed.
    if (refreshToken) {
      try {
        await logout({ refreshToken }).unwrap();
      } catch {
        // Logout is best-effort: the local session is cleared regardless, and the
        // token expires on its own.
      }
    }
    dispatch(loggedOut());
    router.replace('/login');
  };

  const nextTheme = theme === 'dark' ? 'light' : theme === 'light' ? 'system' : 'dark';

  return (
    <div className="min-h-screen">
      <header
        className="sticky top-0 z-30 border-b backdrop-blur-md"
        style={{
          background: 'color-mix(in srgb, var(--plane) 82%, transparent)',
          borderColor: 'var(--border)',
        }}
      >
        <div className="mx-auto max-w-[1600px] px-4">
          {/* Band one: identity, live tape, account. */}
          <div className="flex h-14 items-center gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <BrandMark size={20} />
              <span
                className="truncate text-[15px] font-semibold"
                style={{
                  color: 'var(--text-primary)',
                  fontFamily: 'var(--font-display)',
                }}
              >
                {user.organizationName || 'Analytics'}
              </span>
            </div>

            {/*
              The tape needs ~250px of uninterrupted width to be worth reading, and
              below `lg` that width belongs to the nav. Hidden rather than shrunk: a
              twelve-bar tape is decoration, and the connection badge beside it already
              carries the "are we live" answer on a small screen.
            */}
            <div className="mx-auto hidden lg:block">
              <LiveRibbon />
            </div>

            <div className="ml-auto flex shrink-0 items-center gap-1.5 lg:ml-0">
              <ConnectionBadge status={status} />
              <NotificationBell />

              <IconButton
                onClick={() => dispatch(themeSet(nextTheme))}
                title={`Theme: ${theme}. Switches to ${nextTheme}.`}
                label={`Theme: ${theme}. Switch to ${nextTheme}.`}
              >
                {/*
                  `mode="wait"` and `initial={false}`: the outgoing glyph rotates away
                  before the incoming one arrives, so the two never overlap inside a
                  28px button — and `initial={false}` stops the icon spinning in on
                  first paint, which would announce a state change that did not happen.
                */}
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={theme}
                    initial={{ opacity: 0, rotate: -75, scale: 0.6 }}
                    animate={{ opacity: 1, rotate: 0, scale: 1 }}
                    exit={{ opacity: 0, rotate: 75, scale: 0.6 }}
                    transition={{ duration: DURATION.fast }}
                    className="block text-[12px] leading-none"
                    aria-hidden="true"
                  >
                    {theme === 'dark' ? '☾' : theme === 'light' ? '☀' : '◐'}
                  </motion.span>
                </AnimatePresence>
              </IconButton>

              <div
                className="ml-1 flex items-center gap-2 border-l pl-2.5"
                style={{ borderColor: 'var(--border)' }}
              >
                <div className="hidden text-right sm:block">
                  <div
                    className="text-[11px] leading-tight font-medium"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {user.name}
                  </div>
                  <div className="eyebrow leading-tight">{user.role}</div>
                </div>
                <motion.button
                  type="button"
                  onClick={() => void onLogout()}
                  whileHover={{ y: -1 }}
                  whileTap={{ scale: 0.96 }}
                  transition={slideIndicator}
                  className="rounded-md px-2 py-1 text-[11px] transition-colors hover:bg-[var(--surface-hover)]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Sign out
                </motion.button>
              </div>
            </div>
          </div>

          {/* Band two: sections. */}
          <nav aria-label="Sections" className="scroll-x flex items-center gap-0.5 pb-2">
            {NAV.map((item) => {
              // Exact match for the index route; prefix match for the rest, so
              // /dashboard is not highlighted while on /dashboard/orders.
              const active =
                item.href === '/dashboard'
                  ? pathname === '/dashboard'
                  : pathname.startsWith(item.href);

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className="relative rounded-full px-3 py-1.5 text-[12px] whitespace-nowrap transition-colors"
                  style={{
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    fontWeight: active ? 500 : 400,
                  }}
                >
                  {/*
                    One indicator that travels, rather than six that blink.

                    `layoutId` makes framer-motion treat the marker under the old tab
                    and the marker under the new one as the same object, so it
                    interpolates between their measured boxes. The slide is derived from
                    real layout, which is why it stays correct when the nav scrolls
                    horizontally on a narrow screen.

                    The fill is 10% of the accent rather than the accent itself: the
                    label sits on top of it, and a solid accent would drop 12px text to
                    roughly 3.9:1 against the light plane. Ink and weight carry the
                    state; the fill is only where the eye lands.
                  */}
                  {active ? (
                    <motion.span
                      layoutId="nav-active-pill"
                      transition={slideIndicator}
                      className="absolute inset-0 rounded-full"
                      style={{
                        background:
                          'color-mix(in srgb, var(--series-1) 10%, transparent)',
                        boxShadow:
                          'inset 0 0 0 1px color-mix(in srgb, var(--series-1) 24%, transparent)',
                      }}
                    />
                  ) : null}
                  <span className="relative">{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>
      </header>

      <main id="main" className="mx-auto max-w-[1600px] px-4 pt-4 pb-12">
        {children}
      </main>
    </div>
  );
}

/**
 * Square icon control, 28px.
 *
 * A `motion.button` rather than a styled one so a press gives physical feedback. The
 * scale is small — 6% — because the button is 28px and anything more reads as the
 * control breaking rather than depressing.
 */
function IconButton({
  onClick,
  title,
  label,
  children,
}: {
  onClick: () => void;
  title: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <motion.button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={label}
      whileHover={{ y: -1 }}
      whileTap={{ scale: 0.94 }}
      transition={slideIndicator}
      className="grid size-7 place-items-center rounded-md transition-colors hover:bg-[var(--surface-hover)]"
      style={{ color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
    >
      {children}
    </motion.button>
  );
}

function ConnectionBadge({ status }: { status: string }) {
  const live = status === 'connected';
  const label = live
    ? 'Live'
    : status === 'connecting'
      ? 'Connecting'
      : status === 'disconnected'
        ? 'Offline'
        : 'Idle';

  return (
    <span
      className="flex items-center gap-1.5 rounded-full px-2 py-1 text-[10px]"
      style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
      title={`Real-time connection: ${label}`}
    >
      <span
        className={`live-dot ${live ? 'live-dot--on' : ''}`}
        style={live ? undefined : { background: 'var(--text-muted)', boxShadow: 'none' }}
        aria-hidden="true"
      />
      {/*
        The label crossfades rather than swapping. Connection state changes on its own
        while nobody is watching for it, and a word that dissolves into another word
        registers in peripheral vision in a way an instant replacement does not.

        The `inline-grid` wrapper is what stops it collapsing: during the crossfade both
        words are in the DOM, and in normal flow the badge would briefly be wide enough
        for "ConnectingLive" and then snap back.
      */}
      <span className="relative inline-grid">
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={label}
            initial={{ opacity: 0, y: -3 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 3 }}
            transition={{ duration: DURATION.fast }}
            style={{ color: 'var(--text-secondary)' }}
          >
            {label}
          </motion.span>
        </AnimatePresence>
      </span>
    </span>
  );
}
