import { ServiceEditor } from '@/components/dashboard/universal/ServiceEditor';

export const metadata = { title: 'Service' };

export default async function ServicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ServiceEditor serviceId={id} />;
}
