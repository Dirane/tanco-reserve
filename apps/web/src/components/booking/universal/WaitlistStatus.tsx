'use client';
import { BusinessUnavailable, isBusinessUnavailable } from '../BusinessUnavailable';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Bell, CalendarDays, Clock, Hash, ListOrdered, Package } from 'lucide-react';
import type { WaitlistStatus as WStatus } from '@tanco/shared';
import { apiFetch, isApiError } from '@/lib/api';
import { formatDateTime, formatLongDate, hhmmLabel } from '@/lib/format';
import type { UniversalCatalog, WaitlistEntryPublic } from '@/lib/types-public';
import { Alert, Badge, Button, EmptyState, ErrorState, LinkButton, PageSpinner, type Tone } from '@/components/ui';
import { useEmbed } from '../BookingShell';
import { useCatalog } from '../hooks';
import { SummaryList } from '../SummaryList';
import { BusinessHeader } from './BusinessHeader';
import { claimToken } from './lib/bodies';
import { useWaitlistEntry } from './lib/hooks';
import { usePublicT } from './lib/i18n';

const TONE: Record<WStatus, Tone> = { WAITING: 'info', OFFERED: 'warning', BOOKED: 'success', EXPIRED: 'neutral', CANCELLED: 'danger' };

export function WaitlistStatusView({ slug, token }: { slug: string; token: string }) {
  const t = usePublicT('svc.waitlistStatus');
  const tw = usePublicT('svc.waitlistStatuses');
  const { href } = useEmbed();
  const queryClient = useQueryClient();
  const catalog = useCatalog(slug);
  const q = useWaitlistEntry(token);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  if (q.isPending) return <PageSpinner label={t('loading')} />;
  if (q.isError) {
    if (isBusinessUnavailable(q.error)) return <BusinessUnavailable />;
    if (isApiError(q.error, 'NOT_FOUND')) return <EmptyState title={t('notFoundTitle')} description={t('notFoundBody')} action={<LinkButton href={href(`/${slug}`)} variant="secondary">{t('backToBusiness')}</LinkButton>} />;
    return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  }
  const e = q.data;
  const zone = e.restaurant?.time_zone ?? catalog.data?.restaurant.time_zone ?? 'UTC';
  const claim = e.status === 'OFFERED' ? claimToken(e) : null;

  const cancel = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch<WaitlistEntryPublic>(`/v1/public/waitlist/${encodeURIComponent(token)}/cancel`, { method: 'POST', body: {} });
      queryClient.setQueryData(['waitlist-entry', token], { ...e, ...(res && typeof res === 'object' ? res : {}), status: res?.status ?? 'CANCELLED' });
      setConfirming(false);
      setMessage({ tone: 'success', text: t('cancelled') });
    } catch (err) {
      setMessage({ tone: 'danger', text: err instanceof Error ? err.message : t('cancelError') });
    } finally {
      setBusy(false);
    }
  };

  const preferred = e.preferred_from || e.preferred_to ? [e.preferred_from ? hhmmLabel(e.preferred_from) : '…', e.preferred_to ? hhmmLabel(e.preferred_to) : '…'].join(' – ') : null;

  return (
    <div className="flex flex-col gap-6">
      {catalog.data && <BusinessHeader catalog={catalog.data as UniversalCatalog} compact />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-accent">{t('eyebrow')}</p>
          <h1 className="font-display text-3xl font-semibold">{t('title')}</h1>
        </div>
        <Badge tone={TONE[e.status] ?? 'neutral'} dot>
          {tw(e.status)}
        </Badge>
      </div>
      {message && (
        <Alert tone={message.tone} live>
          {message.text}
        </Alert>
      )}
      <p className="text-ink-muted">{t(`explain_${e.status}`)}</p>
      {claim && (
        <Alert tone="warning" title={t('offerTitle')} live>
          {e.offer?.expires_at ? t('offerUntil', { when: formatDateTime(e.offer.expires_at, zone) }) : t('offerBody')}
          <div className="mt-3">
            <LinkButton href={href(`/${slug}/claim/${encodeURIComponent(claim)}`)} variant="accent">
              <Bell size={17} aria-hidden="true" />
              {t('claim')}
            </LinkButton>
          </div>
        </Alert>
      )}
      <div className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
        <SummaryList
          items={[
            ...(e.service ? [{ icon: Package, label: t('service'), value: e.service.name, wide: true }] : []),
            { icon: CalendarDays, label: t('date'), value: e.offer ? formatDateTime(e.offer.start, zone) : formatLongDate(e.date) },
            ...(preferred ? [{ icon: Clock, label: t('preferred'), value: preferred }] : []),
            ...(e.position && e.status === 'WAITING' ? [{ icon: ListOrdered, label: t('position'), value: t('positionValue', { position: e.position }) }] : []),
            { icon: Hash, label: t('reference'), value: <span className="tabular font-mono tracking-wide">{e.reference}</span> },
          ]}
        />
      </div>
      {(e.status === 'WAITING' || e.status === 'OFFERED') &&
        (confirming ? (
          <section aria-labelledby="wl-cancel" className="rounded-2xl border border-danger/30 bg-danger-soft/50 p-5">
            <h2 id="wl-cancel" className="text-lg font-semibold">
              {t('cancelTitle')}
            </h2>
            <p className="mt-1 text-sm text-ink-muted">{t('cancelBody')}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="danger" loading={busy} onClick={cancel}>
                {t('cancelConfirm')}
              </Button>
              <Button variant="ghost" onClick={() => setConfirming(false)} disabled={busy}>
                {t('keep')}
              </Button>
            </div>
          </section>
        ) : (
          <Button variant="secondary" className="text-danger" onClick={() => setConfirming(true)}>
            {t('leave')}
          </Button>
        ))}
      <LinkButton href={href(`/${slug}`)} variant="ghost">
        {t('backToBusiness')}
      </LinkButton>
    </div>
  );
}
