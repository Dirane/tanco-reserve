import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { AuditLog } from '@/components/dashboard/settings/AuditLog';

export async function generateMetadata() {
  const t = await getTranslations('dashboard.nav');
  return { title: t('audit') };
}

export default async function Page() {
  const t = await getTranslations('dashboard.pages.audit');
  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      <AuditLog />
    </>
  );
}
