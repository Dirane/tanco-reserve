'use client';
import { usePublicT } from './lib/i18n';

export function NotLiveCard({ phone }: { phone: string | null }) {
  const t = usePublicT('svc.notLive');
  return (
    <div className="rounded-2xl border border-line bg-surface p-6 text-center shadow-[var(--shadow-card)]">
      <p className="font-display text-xl font-semibold">{t('title')}</p>
      <p className="mt-2 text-ink-muted">{t('body')}</p>
      {phone && (
        <a href={`tel:${phone.replace(/\s/g, '')}`} className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-accent px-5 font-medium text-accent-ink">
          {t('call', { phone })}
        </a>
      )}
    </div>
  );
}
