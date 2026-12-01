import { getTranslations } from 'next-intl/server';
import { TenantSettings } from '@/components/dashboard/settings/TenantSettings';

export async function generateMetadata() {
  const t = await getTranslations('dashboard.nav');
  return { title: t('business') };
}

export default function Page() {
  return <TenantSettings />;
}
