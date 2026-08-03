'use client';

import { motion } from 'framer-motion';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { EASE_OUT_QUART } from '@/lib/motion';

/**
 * Section-to-section transition.
 *
 * Keyed on the pathname, so navigating from Revenue to Orders remounts the subtree
 * and the new section fades up over 280ms. That is enough to signal "this is a
 * different view of the same data" without making the reader wait to read it.
 *
 * There is no exit animation and no `AnimatePresence`, which is a deliberate choice
 * rather than an omission. `mode="wait"` would hold the outgoing section on screen
 * until its exit finished and only then mount the incoming one, adding its full
 * duration to every navigation — on a dashboard where each section fires four or five
 * queries on mount, delaying that mount delays the data. Overlapping the two instead
 * means both sections are briefly in the DOM, which for a page-level swap shows as a
 * cross-dissolve of entire layouts.
 *
 * The filter bar deliberately sits outside this wrapper, in the layout. It survives
 * navigation, so the selected date range carries across sections instead of appearing
 * to be re-created each time.
 */
export function PageTransition({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  return (
    <motion.div
      key={pathname}
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: EASE_OUT_QUART }}
    >
      {children}
    </motion.div>
  );
}
