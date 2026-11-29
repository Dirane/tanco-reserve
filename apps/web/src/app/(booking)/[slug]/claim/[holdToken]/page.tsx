import type { Metadata } from 'next';
import { BookingShell } from '@/components/booking/BookingShell';
import { ClaimHold } from '@/components/booking/universal/ClaimHold';

export const metadata: Metadata = { title: 'Claim your spot', robots: { index: false } };

type Props = { params: Promise<{ slug: string; holdToken: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function ClaimPage({ params, searchParams }: Props) {
  const { slug, holdToken } = await params;
  const sp = await searchParams;
  return (
    <BookingShell embed={sp.embed === '1'} pk={typeof sp.pk === 'string' ? sp.pk : null} slug={slug}>
      <ClaimHold slug={slug} holdToken={holdToken} />
    </BookingShell>
  );
}
