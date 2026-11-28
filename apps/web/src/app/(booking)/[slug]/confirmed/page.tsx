import type { Metadata } from 'next';
import { BookingShell } from '@/components/booking/BookingShell';
import { Confirmation } from '@/components/booking/Confirmation';

export const metadata: Metadata = { title: 'Booking confirmed', robots: { index: false } };

export default async function ConfirmedPage({ params, searchParams }: PageProps<'/[slug]/confirmed'>) {
  const { slug } = await params;
  const sp = await searchParams;
  const token = typeof sp.token === 'string' ? sp.token : '';
  return (
    <BookingShell embed={sp.embed === '1'} pk={typeof sp.pk === 'string' ? sp.pk : null} slug={slug}>
      <Confirmation token={token} />
    </BookingShell>
  );
}
