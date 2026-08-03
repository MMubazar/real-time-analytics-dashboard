import type { Metadata } from 'next';
import { OrdersSection } from '@/components/dashboard/OrdersSection';

export const metadata: Metadata = { title: 'Orders' };

export default function OrdersPage() {
  return <OrdersSection />;
}
