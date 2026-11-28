import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { PaymentsList } from '@/components/dashboard/settings/PaymentsList';

export async function generateMetadata() {
  const t = await getTranslations('dashboard.nav');
  return { title: t('payments') };
}

export default async function Page() {
  const t = await getTranslations('dashboard.pages.payments');
  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      <PaymentsList />
    </>
  );
}
