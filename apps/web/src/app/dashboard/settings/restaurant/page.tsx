import { getTranslations } from 'next-intl/server';
import { RestaurantSettings } from '@/components/dashboard/settings/RestaurantSettings';

export async function generateMetadata() {
  const t = await getTranslations('dashboard.nav');
  return { title: t('restaurant') };
}

export default function Page() {
  return <RestaurantSettings />;
}
