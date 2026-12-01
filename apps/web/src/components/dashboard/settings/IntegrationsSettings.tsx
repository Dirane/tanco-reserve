'use client';
import { useTranslations } from 'next-intl';
import { CalendarDays, CreditCard, Mail, MessageSquare, type LucideIcon } from 'lucide-react';
import { formatDateTime } from '@/lib/format';
import type { IntegrationStatus, Integrations } from '@/lib/types';
import { Badge, Button, Card, CardBody, ErrorState, SimulatedBadge, Skeleton, useToast } from '@/components/ui';
import { useAdminMutation, useAdminQuery, useTenantQuery } from '../hooks';

export function IntegrationsSettings() {
  const t = useTranslations('dashboard.settings.integrations');
  const toast = useToast();
  const zone = useTenantQuery().data?.timeZone ?? 'UTC';
  const q = useAdminQuery<Integrations>(['integrations'], '/v1/admin/integrations');
  const connect = useAdminMutation<void, { authUrl?: string; simulated?: boolean }>(() => ({ path: '/v1/admin/integrations/google/connect', method: 'POST' }), {
    invalidate: [['integrations']],
    onSuccess: (res) => {
      if (res.authUrl) window.location.assign(res.authUrl);
      else toast.show(t('icsMode'), 'info');
    },
  });

  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;

  const rows: { key: keyof Integrations; icon: LucideIcon }[] = [
    { key: 'payment', icon: CreditCard },
    { key: 'email', icon: Mail },
    { key: 'sms', icon: MessageSquare },
    { key: 'calendar', icon: CalendarDays },
  ];

  const isSim = (s: IntegrationStatus) => /sim|ics|console|log/i.test(s.mode);

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {rows.map(({ key, icon: Icon }) => {
        const s = q.data[key];
        if (!s) return null;
        return (
          <Card key={key}>
            <CardBody className="flex flex-col gap-3">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-surface-muted text-ink-muted">
                  <Icon size={20} aria-hidden="true" />
                </span>
                <div className="flex-1">
                  <p className="font-semibold">{t(`${key}.title`)}</p>
                  <p className="text-sm text-ink-muted">{t(`${key}.body`)}</p>
                </div>
                {isSim(s) ? <SimulatedBadge /> : <Badge tone="success" dot>{s.mode}</Badge>}
              </div>
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <dt className="text-ink-subtle">{t('mode')}</dt>
                <dd className="font-mono text-xs">{s.mode}</dd>
                {s.status && (
                  <>
                    <dt className="text-ink-subtle">{t('status')}</dt>
                    <dd>{s.status}</dd>
                  </>
                )}
                {key === 'calendar' && (
                  <>
                    <dt className="text-ink-subtle">{t('connected')}</dt>
                    <dd>{s.connected ? t('yes') : t('no')}</dd>
                    {s.lastSyncAt && (
                      <>
                        <dt className="text-ink-subtle">{t('lastSync')}</dt>
                        <dd>{formatDateTime(s.lastSyncAt, zone)}</dd>
                      </>
                    )}
                  </>
                )}
              </dl>
              {key === 'calendar' && !s.connected && (
                <div>
                  <Button variant="secondary" loading={connect.isPending} onClick={() => connect.mutate()}>
                    {t('connectGoogle')}
                  </Button>
                </div>
              )}
            </CardBody>
          </Card>
        );
      })}
    </div>
  );
}
