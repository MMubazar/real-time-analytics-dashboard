'use client';

import { MotionConfig } from 'framer-motion';
import { useEffect, useRef, type ReactNode } from 'react';
import { Provider } from 'react-redux';
import { initStoreListeners, makeStore, type AppStore } from '@/store';
import { restoreSession } from '@/store/slices/authSlice';
import { systemThemeChanged, themeRestored } from '@/store/slices/uiSlice';
import { SocketBridge } from './SocketBridge';

/**
 * Client-side root.
 *
 * The store is created in a ref rather than at module scope: a module-level store
 * is shared across requests on the server, which would leak one user's session into
 * another's render. A ref gives each mount its own instance and keeps it stable
 * across re-renders.
 */
export function AppProviders({ children }: { children: ReactNode }) {
  const storeRef = useRef<AppStore | null>(null);
  storeRef.current ??= makeStore();
  const store = storeRef.current;

  useEffect(() => {
    // Both reads touch localStorage and matchMedia, so they must happen after
    // mount — doing them during render would break SSR and cause a hydration
    // mismatch between the server's markup and the client's.
    store.dispatch(themeRestored());
    store.dispatch(restoreSession());

    const teardownListeners = initStoreListeners(store);

    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystemThemeChange = (event: MediaQueryListEvent) => {
      store.dispatch(systemThemeChanged(event.matches ? 'dark' : 'light'));
    };
    media.addEventListener('change', onSystemThemeChange);

    return () => {
      media.removeEventListener('change', onSystemThemeChange);
      teardownListeners();
    };
  }, [store]);

  return (
    <Provider store={store}>
      {/*
        `reducedMotion="user"` makes every framer-motion component in the tree honour
        the OS setting without each one asking. It suppresses transforms and opacity
        transitions while still applying the final values, so a reveal that would have
        risen 8px simply appears — the layout never depends on an animation having run.

        The imperative half of the app is guarded separately: GSAP writes inline
        styles, which no stylesheet or provider can override, so those timelines check
        `prefersReducedMotion()` themselves. See `lib/gsap.ts`.
      */}
      <MotionConfig reducedMotion="user">
        <SocketBridge />
        {children}
      </MotionConfig>
    </Provider>
  );
}
