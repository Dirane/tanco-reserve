import type { Metadata } from 'next';
import { BookingShell } from '@/components/booking/BookingShell';
import { ServiceBookingFlow } from '@/components/booking/universal/ServiceBookingFlow';
import { fetchCatalogForMetadata, titleFromSlug } from '@/components/booking/universal/lib/server-catalog';

type Props = { params: Promise<{ slug: string; serviceId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, serviceId } = await params;
  const catalog = await fetchCatalogForMetadata(slug);
  const name = catalog?.restaurant.name ?? titleFromSlug(slug);
  const service = catalog?.services?.find((s) => s.id === serviceId);
  return { title: service ? `${service.name} · ${name}` : `Book online with ${name}` };
}

export default async function ServiceBookingPage({ params, searchParams }: Props) {
  const { slug, serviceId } = await params;
  const sp = await searchParams;
  return (
    <BookingShell embed={sp.embed === '1'} pk={typeof sp.pk === 'string' ? sp.pk : null} slug={slug} layout="wide">
      <ServiceBookingFlow slug={slug} serviceId={serviceId} />
    </BookingShell>
  );
}
