'use client';

import { useEffect, useRef } from 'react';
import { EASE, gsap, motionSafe } from '@/lib/gsap';

export interface BrandMarkProps {
  /** Box size in px. The bars scale with it. */
  size?: number;
  /** Play the growth sequence on mount. Off in the header, on at sign-in. */
  animate?: boolean;
}

/**
 * The product mark: three bars rising.
 *
 * A single hue at three opacities rather than three different colours. The
 * categorical series palette is an identity channel — blue *is* revenue across every
 * chart in the app — and spending those three hues on a logo would teach the reader
 * an association the logo does not honour.
 *
 * On the login page the bars grow on mount, which is the one place a brand mark has
 * the stage to itself. In the header `animate` is off: the mark is 2% of the screen
 * and re-animating it on every navigation is movement with nothing to say.
 */
export function BrandMark({ size = 22, animate = false }: BrandMarkProps) {
  const ref = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!animate) return;

    return motionSafe(() => {
      const bars = Array.from(ref.current?.querySelectorAll('rect') ?? []);
      if (bars.length === 0) return;

      /**
       * The bars grow by their geometry — `y` and `height` — not by a transform.
       *
       * Scaling was the first instinct and it does not survive contact with SVG. To grow
       * a bar from its baseline you have to move the transform origin off centre, and on
       * an SVG child GSAP implements a moved origin by baking a compensating translation
       * into the element's matrix. That compensation is derived from the state the tween
       * begins in, so the bars ended at the right scale in the wrong place, each left
       * holding a `matrix(1,0,0,1,0,-81)` that put it above the viewBox entirely.
       * `svgOrigin` did not help; it changed the size of the residual, not its existence.
       *
       * Animating `y` and `height` sidesteps the whole question: there is no origin to
       * reason about, because a rect drawn from y=22 with height=0 is already sitting on
       * the baseline. The values are read from the markup rather than duplicated here, so
       * the SVG stays the single definition of the mark's shape.
       *
       * Opacity is deliberately untouched. These rects carry their tone as an `opacity`
       * *attribute* (0.45 / 0.72 / 1) to step one hue, and an animated opacity writes an
       * inline style — which outranks a presentation attribute, and so flattened the
       * three tones into one and left them that way.
       */
      const BASELINE = 22;

      bars.forEach((bar, index) => {
        const y = Number(bar.getAttribute('y'));
        const height = Number(bar.getAttribute('height'));
        if (Number.isNaN(y) || Number.isNaN(height)) return;

        gsap.fromTo(
          bar,
          { attr: { y: BASELINE, height: 0 } },
          {
            attr: { y, height },
            duration: 0.55,
            delay: index * 0.07,
            // A geometric ease, not an overshoot: `back.out` on a height would push the
            // bar past its own full height and pull it back, which on a three-bar logo
            // reads as a glitch rather than as spring.
            ease: EASE.outExpo,
          },
        );
      });
    });
  }, [animate]);

  return (
    <svg
      ref={ref}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect
        x="2"
        y="13"
        width="5"
        height="9"
        rx="1.5"
        fill="var(--series-1)"
        opacity="0.45"
      />
      <rect
        x="9.5"
        y="7"
        width="5"
        height="15"
        rx="1.5"
        fill="var(--series-1)"
        opacity="0.72"
      />
      <rect x="17" y="2" width="5" height="20" rx="1.5" fill="var(--series-1)" />
    </svg>
  );
}
