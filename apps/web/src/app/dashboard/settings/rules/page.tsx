import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { RulesForm } from '@/components/dashboard/settings/RulesForm';

export async function generateMetadata() {
  const t = await getTranslations('dashboard.nav');
  return { title: t('rules') };
}

export default async function Page() {
  const t = await getTranslations('dashboard.pages.rules');
  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      <div className="max-w-4xl">
        <RulesForm />
      </div>
    </>
  );
}
