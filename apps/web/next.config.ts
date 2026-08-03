import { resolve } from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,

  // Emits a self-contained server bundle with a traced, minimal `node_modules`.
  // The Docker runtime stage copies that instead of the full install, which is the
  // difference between a ~150MB image and a ~1GB one. Harmless outside Docker.
  output: 'standalone',

  turbopack: {
    // Pinned to the monorepo root. Turbopack otherwise infers the workspace root by
    // walking up for a lockfile, and on a machine with a stray lockfile in $HOME it
    // picks that instead — which puts the whole home directory in the module graph.
    root: resolve(__dirname, '../..'),
  },

  // `@analytics/shared` ships as untranspiled workspace output. Listing it here
  // lets Next compile it with the app instead of treating it as a prebuilt
  // external, which is what makes a monorepo type-sharing setup work at all.
  transpilePackages: ['@analytics/shared'],

  // Next 16 no longer runs ESLint as part of `next build` (and no longer accepts an
  // `eslint` config key). Linting is the repo-root `npm run lint` step, which is
  // also where the Clean Architecture layer-boundary rules live.

  experimental: {
    // Chart.js and jsPDF are large and only ever imported by client components.
    // Pre-bundling their barrel imports keeps them out of the shared chunk.
    optimizePackageImports: ['chart.js', 'react-chartjs-2', 'date-fns'],
  },

  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
    ];
  },
};

export default nextConfig;
