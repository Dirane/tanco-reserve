import type { Metadata } from 'next';
import { BookingFlow } from '@/components/booking/BookingFlow';
import { BookingShell } from '@/components/booking/BookingShell';

export async function generateMetadata({ params }: PageProps<'/[slug]'>): Promise<Metadata> {
  const { slug } = await params;
  const name = slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return { title: `Book a table at ${name}` };
}

export default async function BookingPage({ params, searchParams }: PageProps<'/[slug]'>) {
  const { slug } = await params;
  const sp = await searchParams;
  const embed = sp.embed === '1';
  const pk = typeof sp.pk === 'string' ? sp.pk : null;
  // Used by the dashboard widget preview to show an unsaved accent colour.
  const previewAccent = typeof sp.preview_accent === 'string' && /^#[0-9a-f]{6}$/i.test(sp.preview_accent) ? sp.preview_accent : null;
  return (
    <BookingShell embed={embed} pk={pk} slug={slug} accent={previewAccent}>
      <BookingFlow slug={slug} />
    </BookingShell>
  );
}
