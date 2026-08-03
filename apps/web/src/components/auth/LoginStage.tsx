'use client';

import type { ReactNode } from 'react';
import { useEffect, useRef } from 'react';
import { EASE, gsap, motionSafe } from '@/lib/gsap';

/**
 * Runs the sign-in page's entrance without making the page a client component.
 *
 * The login page is almost entirely static markup — a heading, a set of demo
 * credentials — and it is the one route an unauthenticated visitor reaches, so it should
 * ship as little JavaScript as it can. Turning the page into a client component to get
 * an animation would move all of that markup into the bundle.
 *
 * This wrapper is the compromise: the page stays a Server Component, and the timeline
 * finds its targets in the DOM by `data-stage` rather than by holding a React ref to
 * each one. That means the animated elements are still server-rendered HTML — the
 * client only contributes the tween.
 *
 * Order comes from document order, which is also reading order, so the sequence walks
 * down the page the way the reader does.
 */
export function LoginStage({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  /**
   * No `onSkip` is needed here, and that is a design decision rather than an oversight:
   * the hidden state lives in the tween's `from` values, not in a CSS class on the
   * markup. So when motion is switched off and the tween never runs, the page renders
   * exactly as the server sent it. Putting `opacity: 0` in a stylesheet instead would
   * mean a reduced-motion visitor gets a blank card.
   */
  useEffect(() => {
    return motionSafe(() => {
      const stages = ref.current?.querySelectorAll('[data-stage]');
      if (!stages?.length) return;

      gsap.fromTo(
        stages,
        { opacity: 0, y: 16 },
        {
          opacity: 1,
          y: 0,
          duration: 0.6,
          stagger: 0.09,
          ease: EASE.outExpo,
          clearProps: 'opacity,transform',
        },
      );
    });
  }, []);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
