'use client';
import { useTranslations } from 'next-intl';
import { CloudOff } from 'lucide-react';
import { isApiError } from '@/lib/api';
import { Button } from './Button';

export function ErrorState({ error, onRetry, title }: { error: unknown; onRetry?: () => void; title?: string }) {
  const t = useTranslations('common');
  const network = isApiError(error, 'NETWORK_ERROR');
  const message = network ? t('networkError') : error instanceof Error ? error.message : t('genericError');
  return (
    <div role="alert" className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <span className="mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-danger-soft text-danger">
        <CloudOff size={22} aria-hidden="true" />
      </span>
      <p className="text-base font-semibold text-ink">{title ?? t('errorTitle')}</p>
      <p className="max-w-sm text-sm text-ink-muted">{message}</p>
      {onRetry && (
        <Button variant="secondary" className="mt-3" onClick={onRetry}>
          {t('retry')}
        </Button>
      )}
    </div>
  );
}
