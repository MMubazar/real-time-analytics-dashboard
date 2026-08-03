import type { Metadata } from 'next';
import { SessionsSection } from '@/components/dashboard/SectionPages';

export const metadata: Metadata = { title: 'Sessions' };

export default function SessionsPage() {
  return <SessionsSection />;
}
