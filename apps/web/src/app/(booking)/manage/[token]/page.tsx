import type { Metadata } from 'next';
import { ManageShell } from '@/components/booking/ManageShell';

export const metadata: Metadata = { title: 'Manage your booking', robots: { index: false } };

export default async function ManagePage({ params, searchParams }: PageProps<'/manage/[token]'>) {
  const { token } = await params;
  const sp = await searchParams;
  return <ManageShell token={token} paid={sp.paid === '1'} embed={sp.embed === '1'} pk={typeof sp.pk === 'string' ? sp.pk : null} />;
}
