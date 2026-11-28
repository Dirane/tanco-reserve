import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { WidgetSettings } from '@/components/dashboard/settings/WidgetSettings';

export async function generateMetadata() {
  const t = await getTranslations('dashboard.nav');
  return { title: t('widget') };
}

export default async function Page() {
  const t = await getTranslations('dashboard.pages.widget');
  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      <WidgetSettings />
    </>
  );
}
