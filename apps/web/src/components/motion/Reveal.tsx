'use client';

import { motion } from 'framer-motion';
import type { ReactNode } from 'react';
import { fadeRise, staggerContainer } from '@/lib/motion';

/**
 * Entry animation wrappers.
 *
 * Three rules hold across all of them, and each exists because of a specific way
 * this dashboard breaks otherwise:
 *
 *  1. **Entry only, never exit.** Nothing here uses `AnimatePresence`. An exit
 *     animation keeps a removed element in the DOM for its duration, which would
 *     mean the chart canvas is still mounted after the reader switched to the table
 *     view — two representations of the same data on screen at once, and a component
 *     test that asserts the chart is gone would be right to fail.
 *  2. **`once: true` on every viewport trigger.** A scroll-linked reveal that
 *     re-fires re-animates panels the reader has already read on the way back up.
 *  3. **Mount-keyed, not render-keyed.** A live `metrics:tick` re-renders the
 *     overview roughly every two seconds. `initial`/`animate` run on mount and are
 *     inert afterwards, so the arrival plays once and a tick cannot restart it.
 */

export interface RevealProps {
  children: ReactNode;
  className?: string;
  /** Seconds. Use only to sequence against a neighbour, not to slow the page down. */
  delay?: number;
  /**
   * Wait until the element scrolls into view instead of animating on mount.
   *
   * The right choice below the fold and the wrong one above it: content already on
   * screen at load should animate immediately, and a viewport trigger for it just
   * adds a frame of uncertainty about whether it will fire at all.
   */
  whenVisible?: boolean;
}

export function Reveal({
  children,
  className,
  delay = 0,
  whenVisible = false,
}: RevealProps) {
  const animation = whenVisible
    ? ({ whileInView: 'visible', viewport: { once: true, margin: '-48px' } } as const)
    : ({ animate: 'visible' } as const);

  return (
    <motion.div
      className={className}
      variants={fadeRise}
      initial="hidden"
      transition={{ delay }}
      {...animation}
    >
      {children}
    </motion.div>
  );
}

/**
 * Staggered group.
 *
 * Wrap a grid or a list, and give each child a `StaggerItem`. The container holds
 * the timing and the children hold the movement, which is what keeps the offsets
 * even — computing per-child delays by index drifts as soon as the list is filtered.
 */
export function Stagger({
  children,
  className,
  whenVisible = false,
}: {
  children: ReactNode;
  className?: string;
  whenVisible?: boolean;
}) {
  const animation = whenVisible
    ? ({ whileInView: 'visible', viewport: { once: true, margin: '-48px' } } as const)
    : ({ animate: 'visible' } as const);

  return (
    <motion.div
      className={className}
      variants={staggerContainer}
      initial="hidden"
      {...animation}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <motion.div className={className} variants={fadeRise}>
      {children}
    </motion.div>
  );
}
