import type { Transition, Variants } from 'framer-motion';

/**
 * Motion vocabulary.
 *
 * The dashboard uses two animation libraries, deliberately split by what they are
 * each good at:
 *
 *  - **framer-motion** owns anything tied to the React lifecycle — entry and exit,
 *    layout changes, presence, gesture states. It knows when a component mounts,
 *    which is exactly the information an imperative tween does not have.
 *  - **GSAP** owns continuous and measured work — tweening a number toward a new
 *    value, drawing an SVG path by its own length, cascading 168 heatmap cells,
 *    scrolling the live tape. See `lib/gsap.ts`.
 *
 * Both read the durations and easings defined here so the two never disagree about
 * how a deceleration feels.
 *
 * The easing curves match the CSS custom properties in `globals.css`. A hover
 * handled by CSS and an entry handled by JS land on the same element constantly, and
 * two different curves on one object is legible as sloppiness even when nobody can
 * name what is wrong.
 */

/** cubic-bezier(0.25, 1, 0.5, 1) — the default. Fast start, long settle. */
export const EASE_OUT_QUART: [number, number, number, number] = [0.25, 1, 0.5, 1];

/** cubic-bezier(0.16, 1, 0.3, 1) — for larger travel, where quart looks abrupt. */
export const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

export const DURATION = {
  fast: 0.14,
  base: 0.24,
  slow: 0.46,
} as const;

/**
 * Reduced-motion check for imperative code.
 *
 * The declarative side is covered by `<MotionConfig reducedMotion="user">` in
 * `AppProviders`, and CSS transitions by the media query in `globals.css`. Neither
 * of those can stop a GSAP timeline, so every timeline in this app is guarded by
 * this function.
 *
 * Returns false during server rendering, where `matchMedia` does not exist. That is
 * the safe answer: the timelines only ever start from a mount effect, which the
 * server does not run.
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * The house entry: 8px of rise and a fade.
 *
 * Small on purpose. A dashboard is a dense grid of panels, and an entry with real
 * travel turns a page load into fourteen objects flying in from different places.
 * The distance is just enough to give the arrival a direction.
 */
export const fadeRise: Variants = {
  hidden: { opacity: 0, y: 8 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: DURATION.slow, ease: EASE_OUT_QUART },
  },
};

/**
 * Stagger container.
 *
 * `delayChildren` lets the shell settle before the content starts, so the load reads
 * as one sequence — chrome, then figures, then charts — rather than as everything
 * racing.
 */
export const staggerContainer: Variants = {
  hidden: {},
  visible: {
    transition: { staggerChildren: 0.05, delayChildren: 0.06 },
  },
};

/** Denser stagger, for rows in a list where 50ms each would read as a slow wipe. */
export const staggerContainerTight: Variants = {
  hidden: {},
  visible: {
    transition: { staggerChildren: 0.022 },
  },
};

/**
 * Dropdown and popover entry.
 *
 * Scales from 96% with the origin set by the caller, so a menu appears to grow out
 * of the control that opened it rather than fading in over the top of it.
 */
export const popover: Variants = {
  hidden: { opacity: 0, scale: 0.96, y: -4 },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: { duration: DURATION.base, ease: EASE_OUT_QUART },
  },
  exit: {
    opacity: 0,
    scale: 0.97,
    y: -3,
    transition: { duration: DURATION.fast, ease: EASE_OUT_QUART },
  },
};

/** A count badge appearing or incrementing: overshoot, then settle. */
export const badgePop: Variants = {
  hidden: { opacity: 0, scale: 0.4 },
  visible: {
    opacity: 1,
    scale: 1,
    transition: { type: 'spring', stiffness: 620, damping: 22, mass: 0.6 },
  },
  exit: { opacity: 0, scale: 0.5, transition: { duration: DURATION.fast } },
};

/**
 * The sliding indicator spring, shared by the nav pill and the date-preset pill.
 *
 * Both are the same idea — one marker that travels between options instead of
 * blinking out here and in over there — so they must move identically. Damped hard
 * enough not to wobble, which on a small pill reads as jelly rather than as spring.
 */
export const slideIndicator: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 34,
  mass: 0.7,
};

/** Hover and press response for a tile that behaves like a physical object. */
export const tileHover = {
  rest: { y: 0, scale: 1 },
  hover: { y: -3, scale: 1.004 },
  press: { y: -1, scale: 0.996 },
} as const;

export const tileTransition: Transition = {
  type: 'spring',
  stiffness: 380,
  damping: 28,
  mass: 0.6,
};
