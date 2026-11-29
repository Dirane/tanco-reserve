import type { Metadata } from 'next';
import { BookingShell } from '@/components/booking/BookingShell';
import { FindBooking } from '@/components/booking/FindBooking';

export const metadata: Metadata = { title: 'Find your booking', robots: { index: false } };

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function FindBookingPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const sp = await searchParams;
  return (
    <BookingShell embed={sp.embed === '1'} pk={typeof sp.pk === 'string' ? sp.pk : null} slug={slug}>
      <FindBooking slug={slug} />
    </BookingShell>
  );
}
