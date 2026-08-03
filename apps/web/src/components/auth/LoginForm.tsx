'use client';

import { loginSchema } from '@analytics/shared';
import { AnimatePresence, motion } from 'framer-motion';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { gsap, motionSafe } from '@/lib/gsap';
import { DURATION, slideIndicator } from '@/lib/motion';
import { useLoginMutation } from '@/store/api/analyticsApi';
import { errorMessageOf } from '@/store/api/baseQuery';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { sessionEstablished } from '@/store/slices/authSlice';

/**
 * Sign-in form.
 *
 * Validated with the same Zod schema the API uses, imported from
 * `@analytics/shared`. That is the point of the shared package: the client cannot
 * drift into accepting a password the server will reject, because there is only one
 * definition of what a valid one is.
 */
export function LoginForm() {
  const router = useRouter();
  const dispatch = useAppDispatch();
  const [login, { isLoading }] = useLoginMutation();

  const existingUser = useAppSelector((state) => state.auth.user);
  const initializing = useAppSelector((state) => state.auth.initializing);

  const [email, setEmail] = useState('admin@acme.test');
  const [password, setPassword] = useState('Password123!');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const formRef = useRef<HTMLFormElement>(null);

  // An already-signed-in visitor hitting /login goes straight through.
  useEffect(() => {
    if (!initializing && existingUser) router.replace('/dashboard');
  }, [initializing, existingUser, router]);

  /**
   * A rejected sign-in shakes the card.
   *
   * The error message is the substance; this is what makes it impossible to miss. It
   * matters here specifically because the failure usually looks like nothing happened —
   * the form still holds the same values, the button returns to its resting label, and
   * a message appearing above the button is easy to overlook when you were expecting a
   * page change.
   *
   * A short, decaying lateral shake and nothing more. It never repeats, and it does not
   * tint or flash the field, because the message already says what is wrong.
   */
  useEffect(() => {
    if (!formError) return;

    return motionSafe(() => {
      const form = formRef.current;
      if (!form) return;
      gsap.fromTo(
        form,
        { x: -9 },
        { x: 0, duration: 0.55, ease: 'elastic.out(1, 0.35)', clearProps: 'transform' },
      );
    });
  }, [formError]);

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      const errors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (typeof key === 'string' && !errors[key]) errors[key] = issue.message;
      }
      setFieldErrors(errors);
      return;
    }
    setFieldErrors({});

    try {
      const session = await login(parsed.data).unwrap();
      dispatch(sessionEstablished(session));
      router.replace('/dashboard');
    } catch (err) {
      setFormError(errorMessageOf(err));
    }
  };

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="card flex flex-col gap-3.5 p-5"
      style={{ boxShadow: 'var(--elev-2)' }}
      noValidate
    >
      <Field
        id="email"
        label="Email"
        type="email"
        value={email}
        onChange={setEmail}
        error={fieldErrors['email']}
        autoComplete="username"
      />
      <Field
        id="password"
        label="Password"
        type="password"
        value={password}
        onChange={setPassword}
        error={fieldErrors['password']}
        autoComplete="current-password"
      />

      {/*
        `height: auto` in the animate state so the button below is pushed down smoothly
        rather than jumping. Framer measures the content and tweens to the measured
        height, which is the one case where animating height is worth its layout cost:
        the alternative is the primary action moving under the reader's cursor between
        one frame and the next, right as they go to click it again.
      */}
      <AnimatePresence initial={false}>
        {formError ? (
          <motion.p
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: DURATION.base }}
            className="overflow-hidden rounded-md px-2.5 py-2 text-[11px]"
            style={{
              color: 'var(--delta-bad)',
              background: 'color-mix(in srgb, var(--delta-bad) 8%, transparent)',
            }}
            role="alert"
          >
            {formError}
          </motion.p>
        ) : null}
      </AnimatePresence>

      <motion.button
        type="submit"
        disabled={isLoading}
        whileHover={isLoading ? undefined : { y: -1 }}
        whileTap={isLoading ? undefined : { scale: 0.985 }}
        transition={slideIndicator}
        className="relative mt-1 overflow-hidden rounded-md py-2.5 text-[13px] font-medium text-white transition-opacity disabled:opacity-70"
        style={{ background: 'var(--series-1)' }}
      >
        {/* An indeterminate sweep, not a percentage bar: the request has no measurable
            progress, and a bar that fills at an invented rate is a lie about how long
            this is going to take. */}
        {isLoading ? <span aria-hidden="true" className="ribbon-sweep" /> : null}
        <span className="relative">{isLoading ? 'Signing in…' : 'Sign in'}</span>
      </motion.button>
    </form>
  );
}

interface FieldProps {
  id: string;
  label: string;
  type: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  autoComplete?: string;
}

function Field({ id, label, type, value, onChange, error, autoComplete }: FieldProps) {
  const [focused, setFocused] = useState(false);

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="eyebrow" style={{ color: 'var(--text-secondary)' }}>
        {label}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        autoComplete={autoComplete}
        // Wires the error message to the input for screen readers, rather than
        // leaving it as unassociated text nearby.
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        className="rounded-md px-3 py-2.5 text-[13px]"
        style={{
          background: 'var(--surface-raised)',
          color: 'var(--text-primary)',
          // The border warms on focus, and that is all. The accessible focus indicator
          // is the app-wide `:focus-visible` outline in `globals.css` — replacing it
          // here with a custom ring would mean this one field announces focus
          // differently from every other control, and any bug in the replacement is a
          // keyboard user unable to tell where they are.
          //
          // An error border outranks focus: a field can be both, and the problem is the
          // more useful of the two to show.
          border: `1px solid ${
            error ? 'var(--delta-bad)' : focused ? 'var(--focus-ring)' : 'var(--border)'
          }`,
          transition: 'border-color var(--dur-fast) var(--ease-out-quart)',
        }}
      />
      <AnimatePresence initial={false}>
        {error ? (
          <motion.span
            id={`${id}-error`}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: DURATION.fast }}
            className="text-[10px]"
            style={{ color: 'var(--delta-bad)' }}
          >
            {error}
          </motion.span>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
