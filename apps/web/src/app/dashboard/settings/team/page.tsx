import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { TeamSettings } from '@/components/dashboard/settings/TeamSettings';

export async function generateMetadata() {
  const t = await getTranslations('dashboard.nav');
  return { title: t('team') };
}

export default async function Page() {
  const t = await getTranslations('dashboard.pages.team');
  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      <TeamSettings />
    </>
  );
}
