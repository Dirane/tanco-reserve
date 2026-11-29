import type { Metadata } from 'next';
import { BookingShell } from '@/components/booking/BookingShell';
import { WaitlistStatusView } from '@/components/booking/universal/WaitlistStatus';

export const metadata: Metadata = { title: 'Your waitlist spot', robots: { index: false } };

type Props = { params: Promise<{ slug: string; token: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function WaitlistPage({ params, searchParams }: Props) {
  const { slug, token } = await params;
  const sp = await searchParams;
  return (
    <BookingShell embed={sp.embed === '1'} pk={typeof sp.pk === 'string' ? sp.pk : null} slug={slug}>
      <WaitlistStatusView slug={slug} token={token} />
    </BookingShell>
  );
}
