import type { Metadata } from 'next';
import { RevenueSection } from '@/components/dashboard/SectionPages';

export const metadata: Metadata = { title: 'Revenue' };

export default function RevenuePage() {
  return <RevenueSection />;
}
