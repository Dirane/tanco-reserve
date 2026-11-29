'use client';
import type { ServiceConfirmResponse } from '@/lib/types-public';
import { Alert } from '@/components/ui';
import { usePublicT } from './lib/i18n';

/** Embedded flows open payment in a new tab (payment pages must not run in third-party iframes). */
export function PendingCheckout({ res }: { res: ServiceConfirmResponse }) {
  const t = usePublicT('svc.checkout');
  return (
    <div className="flex flex-col gap-4">
      <Alert tone="warning" title={t('title')}>
        {t('body')}
      </Alert>
      <a href={res.checkout_url} target="_blank" rel="noopener" className="inline-flex min-h-13 items-center justify-center rounded-xl bg-accent px-6 font-semibold text-accent-ink focus-visible:outline-3 focus-visible:outline-offset-2">
        {t('pay')}
      </a>
      <a href={res.manage_url} target="_blank" rel="noopener" className="text-center text-sm text-ink-muted underline">
        {t('manage')}
      </a>
    </div>
  );
}
