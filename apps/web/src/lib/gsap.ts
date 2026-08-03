import { gsap } from 'gsap';
import { prefersReducedMotion } from './motion';

/**
 * GSAP access, with the two things every timeline in this app needs.
 *
 * Imported from here rather than from `gsap` directly so that:
 *
 *  1. **Reduced motion is not optional.** `motionSafe` is the only entry point, and
 *     it refuses to build a timeline when the user has asked for less movement. A
 *     `prefers-reduced-motion` media query cannot stop a JS tween — GSAP writes
 *     inline transforms frame by frame, and inline styles beat any stylesheet — so
 *     the guard has to live in the code that starts the tween.
 *  2. **Easings match the CSS.** `EASE` maps GSAP's names onto the same curves the
 *     stylesheet uses, so a card whose hover is a CSS transition and whose entry is
 *     a GSAP tween decelerates identically either way.
 */

export { gsap };

/**
 * GSAP equivalents of the CSS easing tokens.
 *
 * `power3.out` is GSAP's closest match to cubic-bezier(0.25, 1, 0.5, 1); `expo.out`
 * to (0.16, 1, 0.3, 1). `back.out` has no CSS twin and is used only where an
 * overshoot is the point, such as a bar arriving on the live tape.
 */
export const EASE = {
  outQuart: 'power3.out',
  outExpo: 'expo.out',
  overshoot: 'back.out(2.2)',
} as const;

/**
 * Runs a GSAP timeline only if motion is welcome, and returns its cleanup.
 *
 * Use it as the whole body of a mount effect:
 *
 *     useEffect(() => motionSafe(() => gsap.from(ref.current, { opacity: 0 })), []);
 *
 * The returned function reverts the animation rather than merely killing it, so the
 * elements are left at their natural values and a re-run starts from a clean slate.
 * Without the revert, a strict-mode double mount leaves the second run tweening from
 * whatever inline transform the first one abandoned.
 *
 * `onSkip` covers the case where an element is only visible *because* something
 * animated it — a path hidden behind a dash offset, say. When motion is off, that
 * element still has to end up visible, so the caller can hand over a plain
 * non-animated setup instead.
 */
export function motionSafe(
  build: (context: gsap.Context) => void,
  onSkip?: () => void,
): () => void {
  if (prefersReducedMotion()) {
    onSkip?.();
    return () => {};
  }

  const context = gsap.context(build);
  return () => context.revert();
}

/**
 * Tweens a number and reports every intermediate value.
 *
 * The counterpart to a CSS transition, which cannot interpolate the *text content*
 * of an element — only its style. Returns a kill function; call it if the target
 * changes again mid-flight, or two tweens will fight over the same readout and it
 * will visibly stutter.
 */
export function tweenNumber(
  from: number,
  to: number,
  onUpdate: (value: number) => void,
  duration = 0.7,
): () => void {
  if (prefersReducedMotion() || from === to) {
    onUpdate(to);
    return () => {};
  }

  const proxy = { value: from };
  const tween = gsap.to(proxy, {
    value: to,
    duration,
    ease: EASE.outQuart,
    onUpdate: () => onUpdate(proxy.value),
    // Lands exactly on the target. Floating-point drift over 40 frames can leave
    // the last painted figure a hair off the real number, which on a currency
    // readout is a wrong number on screen.
    onComplete: () => onUpdate(to),
  });

  return () => tween.kill();
}
