import { redirect } from 'next/navigation';

/**
 * Root route.
 *
 * A server-side redirect rather than a client-side one, so an unauthenticated
 * visitor never downloads or renders the dashboard bundle before being moved on.
 * `AppShell` handles the auth decision from there.
 */
export default function HomePage() {
  redirect('/dashboard');
}
