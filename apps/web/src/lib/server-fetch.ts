import { API_PREFIX } from '@analytics/shared';
import type { ApiSuccess, AuthenticatedUser, DashboardOverview } from '@analytics/shared';
import { cookies } from 'next/headers';
import { rangeForPreset } from '@/store/slices/filtersSlice';
import { ACCESS_COOKIE } from '@/store/slices/authSlice';

/**
 * Server-side data fetching for the first paint.
 *
 * Server Components cannot read `localStorage`, so the access token is mirrored into a
 * readable cookie on login (see `authSlice`) and read back here with `next/headers`.
 * The trade-off is documented in that file and in the README: the cookie is not
 * `httpOnly`, but the token is already in `localStorage` where any XSS can read it, so
 * this adds no new exposure.
 *
 * Requests go to `API_INTERNAL_URL` rather than the public URL — inside Docker the API
 * is reachable as a service name, and routing server-side traffic back out through the
 * host's published port would be both slower and dependent on external DNS.
 */
const INTERNAL_API_URL =
  process.env['API_INTERNAL_URL'] ??
  process.env['NEXT_PUBLIC_API_URL'] ??
  'http://localhost:4000';

/**
 * The range the dashboard opens on.
 *
 * Must match `filtersSlice`'s initial state exactly, or the client's first query
 * addresses a different cache key than the one this payload was fetched under and
 * refetches immediately. Both call `rangeForPreset('30d')`, which truncates to the
 * minute for precisely this reason.
 */
export const DEFAULT_PRESET = '30d' as const;

export interface ServerOverview {
  data: DashboardOverview;
  /** Echoed back so the client can confirm it is reusing the same slice. */
  filter: { from: string; to: string };
}

/**
 * Fetches the dashboard overview during server rendering.
 *
 * Returns `null` rather than throwing on any failure — no cookie, expired token, API
 * down. A failed prefetch is an optimisation that did not happen, not an error worth a
 * 500: the client mounts and queries normally, and the user sees a brief loading state
 * instead of an error page. Throwing here would make an API hiccup take down a page
 * that is perfectly capable of rendering without it.
 */
/**
 * Identifies the caller during server rendering.
 *
 * Necessary because `AppShell` is a client component that gates on session state read
 * from `localStorage` — which does not exist on the server. Without this it renders its
 * "Restoring session…" branch during SSR and discards the server-rendered children
 * entirely, which defeats the whole point of fetching them.
 *
 * Deliberately a real request rather than decoding the JWT locally: decoding without
 * verifying would render a name and role straight out of an unvalidated token. One
 * indexed lookup is a fair price for not displaying attacker-controlled claims.
 */
export async function fetchUserOnServer(): Promise<AuthenticatedUser | null> {
  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  if (!token) return null;

  try {
    const response = await fetch(`${INTERNAL_API_URL}${API_PREFIX}/auth/me`, {
      headers: { Authorization: `Bearer ${decodeURIComponent(token)}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as ApiSuccess<AuthenticatedUser>;
    return body.success ? body.data : null;
  } catch {
    return null;
  }
}

export async function fetchOverviewOnServer(): Promise<ServerOverview | null> {
  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  if (!token) return null;

  const range = rangeForPreset(DEFAULT_PRESET);
  const params = new URLSearchParams({
    from: range.from,
    to: range.to,
    granularity: 'day',
    compare: 'true',
  });

  try {
    const response = await fetch(
      `${INTERNAL_API_URL}${API_PREFIX}/analytics/overview?${params.toString()}`,
      {
        headers: { Authorization: `Bearer ${decodeURIComponent(token)}` },
        // Never cached by Next: this is per-user, tenant-scoped data behind a bearer
        // token. Caching it at the framework layer would risk serving one tenant's
        // numbers to another — the one bug this system must never have.
        cache: 'no-store',
        // Bounded so a slow API delays the response rather than hanging the render.
        signal: AbortSignal.timeout(4000),
      },
    );

    if (!response.ok) return null;

    const body = (await response.json()) as ApiSuccess<DashboardOverview>;
    if (!body.success) return null;

    return { data: body.data, filter: { from: range.from, to: range.to } };
  } catch {
    // Timeout, connection refused, malformed JSON — all the same to the caller.
    return null;
  }
}
