import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { TablesManager } from '@/components/dashboard/settings/TablesManager';

export async function generateMetadata() {
  const t = await getTranslations('dashboard.nav');
  return { title: t('tables') };
}

export default async function Page() {
  const t = await getTranslations('dashboard.pages.tables');
  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      <TablesManager />
    </>
  );
}
