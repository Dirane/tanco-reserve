'use client';
import { useTranslations } from 'next-intl';
import { Store } from 'lucide-react';
import { isApiError } from '@/lib/api';
import { EmptyState, LinkButton } from '@/components/ui';

/** 403 TENANT_DISABLED: the platform suspended this business. Customers get a calm, final message (no retry). */
export const isBusinessUnavailable = (e: unknown) => isApiError(e, 'TENANT_DISABLED');

export function BusinessUnavailable() {
  const t = useTranslations('booking');
  return (
    <EmptyState
      icon={Store}
      headingLevel={1}
      title={t('unavailableTitle')}
      description={t('unavailableBody')}
      action={
        <LinkButton href="/" variant="secondary">
          {t('backHome')}
        </LinkButton>
      }
    />
  );
}
