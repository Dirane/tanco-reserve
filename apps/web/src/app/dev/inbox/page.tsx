import type { Metadata } from 'next';
import { DevInbox } from '@/components/dev/DevInbox';

export const metadata: Metadata = { title: 'Dev inbox', robots: { index: false } };

export default async function DevInboxPage({ searchParams }: PageProps<'/dev/inbox'>) {
  const sp = await searchParams;
  const channel = sp.channel === 'email' || sp.channel === 'sms' || sp.channel === 'webhook' ? sp.channel : 'all';
  return <DevInbox initialChannel={channel} />;
}
