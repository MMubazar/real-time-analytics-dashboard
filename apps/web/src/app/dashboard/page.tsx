import type { Metadata } from 'next';
import { OverviewSection } from '@/components/dashboard/OverviewSection';
import { fetchOverviewOnServer } from '@/lib/server-fetch';

export const metadata: Metadata = { title: 'Overview' };

/**
 * `force-dynamic` is required, not optional.
 *
 * The fetch below reads a per-user cookie. A statically prerendered page would bake
 * one user's figures into the build output and serve them to everyone — the worst
 * possible failure in a multi-tenant product.
 */
export const dynamic = 'force-dynamic';

/**
 * Overview page — an async Server Component that fetches its own first payload.
 *
 * The KPI row is server-rendered with real numbers, so the first paint is useful before
 * any JavaScript executes. `OverviewSection` then takes over on the client for filters,
 * live socket updates, and the charts.
 */
export default async function DashboardPage() {
  // Null when there is no cookie or the API is unreachable, in which case the client
  // loads it normally. A failed prefetch degrades the first paint; it never fails the
  // page.
  const initial = await fetchOverviewOnServer();

  return <OverviewSection initialOverview={initial?.data ?? null} />;
}
