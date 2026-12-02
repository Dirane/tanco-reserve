import { BusinessDetail } from '@/components/platform/BusinessDetail';

export const metadata = { title: 'Business' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <BusinessDetail id={id} />;
}
