import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { HoursManager } from '@/components/dashboard/settings/HoursManager';

export async function generateMetadata() {
  const t = await getTranslations('dashboard.nav');
  return { title: t('hours') };
}

export default async function Page() {
  const t = await getTranslations('dashboard.pages.hours');
  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      <HoursManager />
    </>
  );
}
