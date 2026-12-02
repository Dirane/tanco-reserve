import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { BillingSettings } from '@/components/dashboard/settings/BillingSettings';

export async function generateMetadata() {
  const t = await getTranslations('dashboard.nav');
  return { title: t('billing') };
}

export default async function Page() {
  const t = await getTranslations('dashboard.pages.billing');
  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      <BillingSettings />
    </>
  );
}
