import type { Metadata } from 'next';
import { TrafficSection } from '@/components/dashboard/SectionPages';

export const metadata: Metadata = { title: 'Traffic' };

export default function TrafficPage() {
  return <TrafficSection />;
}
