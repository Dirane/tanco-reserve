import type { Metadata } from 'next';
import { SimCheckout } from '@/components/booking/SimCheckout';

export const metadata: Metadata = { title: 'Simulated checkout', robots: { index: false } };

export default async function SimCheckoutPage({ params }: PageProps<'/sim/checkout/[sessionId]'>) {
  const { sessionId } = await params;
  return <SimCheckout sessionId={sessionId} />;
}
