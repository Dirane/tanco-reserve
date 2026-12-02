'use client';
import { useTranslations } from 'next-intl';
import { CheckCircle2, Circle, Rocket } from 'lucide-react';
import { BOOKING_URL } from '@/lib/api';
import { isOwner, useAuth } from '@/lib/auth';
import type { Tenant } from '@/lib/types';
import { Alert, Badge, Button, Card, CardBody, CardHeader, ErrorState, LinkButton, Skeleton, useToast } from '@/components/ui';
import { useAdminMutation, useTenantQuery } from '../hooks';
import { PageHeader } from '../PageHeader';
import { TenantForm } from './TenantForm';

export function TenantSettings() {
  const t = useTranslations('dashboard.settings.tenant');
  const tenant = useTenantQuery();
  const { role } = useAuth();
  if (tenant.isPending) return <Skeleton className="h-96" />;
  if (tenant.isError) return <ErrorState error={tenant.error} onRetry={() => tenant.refetch()} />;
  const r = tenant.data;
  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card>
          <CardHeader title={t('detailsTitle')} description={t('detailsBody')} />
          <CardBody>
            <TenantForm key={r.id} tenant={r} />
          </CardBody>
        </Card>
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader title={t('publicTitle')} />
            <CardBody className="flex flex-col gap-2 text-sm">
              <p className="text-ink-muted">{t('bookingUrl')}</p>
              <a href={`/${r.slug}`} target="_blank" rel="noopener" className="break-all font-medium text-brand underline underline-offset-2">
                {BOOKING_URL}/{r.slug}
              </a>
              <p className="mt-2 text-ink-muted">{t('statusLabel')}</p>
              <div>
                <Badge tone={r.status === 'LIVE' ? 'success' : 'warning'} dot>
                  {r.status}
                </Badge>
              </div>
            </CardBody>
          </Card>
          {isOwner(role) && <GoLiveCard tenant={r} />}
        </div>
      </div>
    </>
  );
}

export function GoLiveCard({ tenant: r, onLive }: { tenant: Tenant; onLive?: () => void }) {
  const t = useTranslations('dashboard.settings.goLive');
  const toast = useToast();
  const goLive = useAdminMutation<void, Tenant>(() => ({ path: '/v1/admin/tenant/go-live', method: 'POST' }));
  const checks = [
    { ok: r.setup?.hasTables, label: t('hasTables'), href: '/dashboard/settings/tables' },
    { ok: r.setup?.hasPeriods, label: t('hasPeriods'), href: '/dashboard/settings/hours' },
    { ok: r.setup?.hasRules, label: t('hasRules'), href: '/dashboard/settings/rules' },
    { ok: r.setup?.hasPlan, label: t('hasPlan'), href: '/dashboard/settings/billing' },
  ];
  const ready = checks.every((c) => c.ok);
  return (
    <Card>
      <CardHeader title={t('title')} description={r.status === 'LIVE' ? t('liveBody') : t('draftBody')} />
      <CardBody className="flex flex-col gap-3">
        <ul className="flex flex-col gap-2 text-sm">
          {checks.map((c) => (
            <li key={c.label} className="flex items-center gap-2">
              {c.ok ? <CheckCircle2 size={18} className="text-success" aria-hidden="true" /> : <Circle size={18} className="text-ink-subtle" aria-hidden="true" />}
              <span className="flex-1">{c.label}</span>
              <span className="sr-only">{c.ok ? t('done') : t('todo')}</span>
              {!c.ok && (
                <LinkButton href={c.href} variant="ghost" size="sm">
                  {t('fix')}
                </LinkButton>
              )}
            </li>
          ))}
        </ul>
        {goLive.isError && (
          <Alert tone="danger" live>
            {goLive.error.message}
          </Alert>
        )}
        {r.status !== 'LIVE' && (
          <Button
            disabled={!ready}
            loading={goLive.isPending}
            onClick={async () => {
              try {
                await goLive.mutateAsync();
                toast.show(t('success'));
                onLive?.();
              } catch {
                /* shown inline */
              }
            }}
          >
            <Rocket size={16} aria-hidden="true" />
            {t('cta')}
          </Button>
        )}
        {r.status === 'LIVE' && (
          <Alert tone="success" title={t('isLive')}>
            {t('isLiveBody')}
          </Alert>
        )}
      </CardBody>
    </Card>
  );
}
