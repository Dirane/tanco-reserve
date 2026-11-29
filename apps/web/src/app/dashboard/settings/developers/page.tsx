import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { DevelopersSettings } from '@/components/dashboard/universal/DevelopersSettings';

export const metadata = { title: 'Developers' };

export default async function DevelopersPage() {
  // Keys live in messages/en.dashboard.json (not part of the typed en.json key union).
  const t = (await getTranslations('dashboard.pages.developers' as never)) as unknown as (key: string) => string;
  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      <DevelopersSettings />
    </>
  );
}
