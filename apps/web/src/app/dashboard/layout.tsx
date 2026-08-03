import type { ReactNode } from 'react';
import { AppShell } from '@/components/shell/AppShell';
import { PageTransition } from '@/components/shell/PageTransition';
import { FilterBar } from '@/components/dashboard/FilterBar';
import { fetchUserOnServer } from '@/lib/server-fetch';

/**
 * Dynamic because the layout reads a per-user cookie. A prerendered layout would bake
 * one user's name and role into the build output.
 */
export const dynamic = 'force-dynamic';

/**
 * Dashboard layout — a Server Component wrapping the client shell.
 *
 * The filter bar lives here rather than on each page, which is what guarantees one
 * filter row scoping every chart beneath it. Because it is in the layout, navigating
 * between sections preserves the selected range instead of resetting it.
 */
export default async function DashboardLayout({ children }: { children: ReactNode }) {
  // Lets `AppShell` render the real shell during SSR instead of its "restoring
  // session" placeholder, which would otherwise discard everything below it.
  const initialUser = await fetchUserOnServer();

  return (
    <AppShell initialUser={initialUser}>
      <div className="flex flex-col gap-4">
        {/*
          The filter bar sits outside `PageTransition` on purpose. It is part of the
          layout, so it survives navigation — wrapping it in the transition would
          re-key and re-animate it on every section change, making a control that never
          actually changed look like it had just been created.
        */}
        <FilterBar />
        <PageTransition>{children}</PageTransition>
      </div>
    </AppShell>
  );
}
