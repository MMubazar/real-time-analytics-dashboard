import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Mono, Instrument_Sans, Space_Grotesk } from 'next/font/google';
import { AppProviders } from '@/providers/AppProviders';
import './globals.css';

/**
 * The three faces, self-hosted.
 *
 * `next/font` downloads each family at build time and serves it from this origin, so
 * there is no request to a font CDN at runtime — one less third party able to see who
 * is looking at a tenant's revenue.
 *
 * `display: 'swap'` on all three: the alternative, `optional`, silently drops the
 * webfont on a slow connection, and a KPI grid set in the fallback face has different
 * digit widths and reflows the whole row. A brief fallback paint is the better trade.
 *
 * Weights are declared explicitly rather than pulling the full variable range. Only
 * these six are used, and the unused instances are pure payload.
 */
const spaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-space-grotesk',
  display: 'swap',
});

const instrumentSans = Instrument_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-instrument-sans',
  display: 'swap',
});

const plexMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-plex-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: {
    default: 'Analytics — Real-Time Business Intelligence',
    template: '%s · Analytics',
  },
  description:
    'Multi-tenant real-time business analytics: revenue, users, traffic, orders, products, sessions, and conversions.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Both themes are declared so the browser paints native form controls and
  // scrollbars to match before the app's own CSS resolves.
  colorScheme: 'light dark',
};

/**
 * Root layout — a Server Component.
 *
 * The document shell, metadata, and the theme bootstrap script render on the server
 * with no client JavaScript. Only `AppProviders` crosses into the client, so the
 * Redux store and the socket stay out of the server bundle.
 */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      // The three font variables are declared here, at the root, because
      // `globals.css` resolves `--font-sans` and friends against them — a class on
      // body would leave the html element's own font-family unresolved.
      className={`${instrumentSans.variable} ${spaceGrotesk.variable} ${plexMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/*
          Applies the stored theme before first paint.

          Without this the page renders in light mode, then React hydrates and
          switches to dark — a white flash on every load for dark-mode users. It has
          to be inline and blocking for that reason: a deferred script runs too late
          to prevent the flash. `suppressHydrationWarning` above is because this
          script mutates the html element before React sees it.
        */}
        <script
          dangerouslySetInnerHTML={{
            __html: `
(function(){
  try {
    var stored = localStorage.getItem('analytics.theme');
    var pref = stored || 'system';
    if (pref === 'system') {
      // No attribute: the CSS media query takes over and follows the OS.
      document.documentElement.removeAttribute('data-theme');
    } else {
      document.documentElement.setAttribute('data-theme', pref);
    }
  } catch (e) {
    /* localStorage blocked (private mode, cookies off) — fall back to OS. */
  }
})();
            `.trim(),
          }}
        />
      </head>
      <body>
        {/* Skip link: the dashboard has a long nav, and keyboard users need a way
            past it. Visible only on focus. */}
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:px-3 focus:py-2"
          style={{ background: 'var(--surface-raised)', color: 'var(--text-primary)' }}
        >
          Skip to content
        </a>
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
