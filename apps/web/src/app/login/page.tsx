import type { Metadata } from 'next';
import { LoginForm } from '@/components/auth/LoginForm';
import { LoginStage } from '@/components/auth/LoginStage';
import { BrandMark } from '@/components/shell/BrandMark';

export const metadata: Metadata = { title: 'Sign in' };

/**
 * Login page — a Server Component.
 *
 * The page chrome, the heading, and the demo-credential table are all static markup
 * rendered on the server. Only the form itself, the mark's growth sequence, and the
 * entrance timeline are client components, so an unauthenticated visitor downloads
 * almost no JavaScript.
 */
export default function LoginPage() {
  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden px-4 py-10">
      {/*
        The one piece of ambient decoration in the product.

        A dashboard earns its atmosphere from its own data — see the live tape in the
        header — but this page has a single 320px card on it and nothing else, so the
        surface has to carry the character instead. Two drifting washes at 12–16% alpha,
        behind everything, `aria-hidden`, and slow enough (22s) to read as light rather
        than as movement.
      */}
      <span className="ambient-field" aria-hidden="true" />

      <LoginStage className="relative w-full max-w-sm">
        <header data-stage className="mb-6 flex flex-col items-center text-center">
          <span className="mb-3">
            <BrandMark size={34} animate />
          </span>
          <h1
            className="text-[22px] font-semibold"
            style={{
              color: 'var(--text-primary)',
              fontFamily: 'var(--font-display)',
              letterSpacing: '-0.02em',
            }}
          >
            Analytics
          </h1>
          <p className="mt-1 text-[12px]" style={{ color: 'var(--text-muted)' }}>
            Real-time business intelligence
          </p>
        </header>

        <div data-stage>
          <LoginForm />
        </div>

        <section
          data-stage
          className="card mt-4 p-3.5"
          style={{ boxShadow: 'var(--elev-1)' }}
          aria-labelledby="demo-accounts"
        >
          <h2 id="demo-accounts" className="eyebrow mb-2">
            Demo accounts
          </h2>
          <p className="mb-2 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            Password for all: <code className="tabular">Password123!</code>
          </p>
          <ul className="flex flex-col gap-1 text-[11px]">
            {[
              { email: 'admin@acme.test', role: 'admin', can: 'everything, all tenants' },
              {
                email: 'manager@acme.test',
                role: 'manager',
                can: 'read, export, ingest',
              },
              { email: 'viewer@acme.test', role: 'viewer', can: 'read only' },
            ].map((account) => (
              <li
                key={account.email}
                className="flex items-baseline justify-between gap-2"
              >
                <code className="tabular" style={{ color: 'var(--text-primary)' }}>
                  {account.email}
                </code>
                <span style={{ color: 'var(--text-muted)' }}>{account.can}</span>
              </li>
            ))}
          </ul>
        </section>
      </LoginStage>
    </div>
  );
}
