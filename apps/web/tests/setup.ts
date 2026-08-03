import '@testing-library/jest-dom/vitest';
import { afterEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';

// Unmount between tests so a component's state cannot leak into the next one.
afterEach(() => cleanup());

/**
 * jsdom implements neither of these, and both are read during render:
 * `matchMedia` by the theme resolution, `ResizeObserver` by Chart.js.
 */
if (!window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  });
}

global.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;
