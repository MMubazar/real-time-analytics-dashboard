import type { Metadata } from 'next';
import { ProductsSection } from '@/components/dashboard/SectionPages';

export const metadata: Metadata = { title: 'Products' };

export default function ProductsPage() {
  return <ProductsSection />;
}
