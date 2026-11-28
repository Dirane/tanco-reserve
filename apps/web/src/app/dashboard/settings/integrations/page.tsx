import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { IntegrationsSettings } from '@/components/dashboard/settings/IntegrationsSettings';

export async function generateMetadata() {
  const t = await getTranslations('dashboard.nav');
  return { title: t('integrations') };
}

export default async function Page() {
  const t = await getTranslations('dashboard.pages.integrations');
  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      <IntegrationsSettings />
    </>
  );
}
