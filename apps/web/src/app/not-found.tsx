import { getTranslations } from 'next-intl/server';
import { LinkButton } from '@/components/ui/Button';

export default async function NotFound() {
  const t = await getTranslations('common');
  return (
    <main className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center gap-3 px-6 text-center">
      <p className="font-display text-6xl text-brand">404</p>
      <h1 className="text-xl font-semibold">{t('notFoundTitle')}</h1>
      <p className="text-ink-muted">{t('notFoundBody')}</p>
      <LinkButton href="/" variant="secondary" className="mt-4">
        {t('backHome')}
      </LinkButton>
    </main>
  );
}
