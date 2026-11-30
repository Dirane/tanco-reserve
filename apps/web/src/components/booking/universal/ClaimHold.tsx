'use client';
import { BusinessUnavailable, isBusinessUnavailable } from '../BusinessUnavailable';
import { useCallback, useState } from 'react';
import { CalendarDays, Gift, Package, TimerOff } from 'lucide-react';
import { isApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { HoldSummary, UniversalCatalog } from '@/lib/types-public';
import { EmptyState, ErrorState, LinkButton, PageSpinner } from '@/components/ui';
import { useEmbed } from '../BookingShell';
import { Countdown } from '../Countdown';
import { useCatalog } from '../hooks';
import { SummaryList } from '../SummaryList';
import { BusinessHeader } from './BusinessHeader';
import { PendingCheckout } from './PendingCheckout';
import { QuoteBreakdown } from './QuoteSummary';
import { ServiceDetailsForm } from './ServiceDetailsForm';
import { formatStayDates } from './StayPicker';
import { useConfirm } from './useConfirm';
import { useHoldSummary } from './lib/hooks';
import { usePublicT } from './lib/i18n';
import { useServiceLabels } from './lib/useLabels';

/** Waitlist claim: shows the offered hold with its countdown, then the details form to confirm it. */
export function ClaimHold({ slug, holdToken }: { slug: string; holdToken: string }) {
  const t = usePublicT('svc.claim');
  const { href } = useEmbed();
  const catalog = useCatalog(slug);
  const hold = useHoldSummary(holdToken);
  const [expired, setExpired] = useState(false);
  const onExpired = useCallback(() => setExpired(true), []);

  if (hold.isPending || catalog.isPending) return <PageSpinner label={t('loading')} />;
  const gone =
    expired ||
    (hold.isError && (isApiError(hold.error, 'HOLD_EXPIRED') || isApiError(hold.error, 'NOT_FOUND'))) ||
    (hold.data && hold.data.status && hold.data.status !== 'HELD');
  if (gone) {
    return (
      <EmptyState
        icon={TimerOff}
        title={t('expiredTitle')}
        description={t('expiredBody')}
        action={<LinkButton href={href(`/${slug}`)} variant="accent">{t('bookAgain')}</LinkButton>}
      />
    );
  }
  if (hold.isError && isBusinessUnavailable(hold.error)) return <BusinessUnavailable />;
  if (hold.isError) return <ErrorState error={hold.error} onRetry={() => hold.refetch()} />;
  if (catalog.isError && isBusinessUnavailable(catalog.error)) return <BusinessUnavailable />;
  if (catalog.isError) return <ErrorState error={catalog.error} onRetry={() => catalog.refetch()} />;
  return <Claim catalog={catalog.data as UniversalCatalog} hold={hold.data!} holdToken={holdToken} onExpired={onExpired} />;
}

function Claim({ catalog, hold, holdToken, onExpired }: { catalog: UniversalCatalog; hold: HoldSummary; holdToken: string; onExpired: () => void }) {
  const t = usePublicT('svc.claim');
  const labels = useServiceLabels();
  const slug = catalog.restaurant.slug;
  const zone = catalog.restaurant.time_zone;
  const service = catalog.services?.find((s) => s.id === hold.service?.id);
  const [taken, setTaken] = useState(false);
  const confirm = useConfirm({ catalog, slug, onExpired, onTaken: () => setTaken(true) });
  const model = hold.service?.model ?? service?.model ?? 'TIME_SLOT';
  const qty = hold.quantity ?? hold.party_size;
  const when = hold.check_in && hold.check_out ? formatStayDates(hold.check_in, hold.check_out) : formatDateTime(hold.start, zone);

  if (confirm.pendingCheckout?.checkout_url) return <PendingCheckout res={confirm.pendingCheckout} />;
  if (taken) return <EmptyState icon={TimerOff} title={t('expiredTitle')} description={t('expiredBody')} />;

  return (
    <div className="flex flex-col gap-6">
      <BusinessHeader catalog={catalog} compact />
      <div>
        <p className="flex items-center gap-2 text-sm font-medium text-accent">
          <Gift size={16} aria-hidden="true" />
          {t('eyebrow')}
        </p>
        <h1 className="font-display text-3xl font-semibold">{t('title')}</h1>
        <p className="mt-1 text-ink-muted">{t('body')}</p>
      </div>
      <div className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
        <SummaryList
          items={[
            { icon: Package, label: t('service'), value: hold.service?.name ?? service?.name ?? '', wide: true },
            { icon: CalendarDays, label: t('when'), value: when, wide: true },
            { icon: Package, label: t('quantity'), value: labels.quantity(model, qty) },
          ]}
        />
        {hold.quote && (
          <div className="mt-4 border-t border-line pt-4">
            <QuoteBreakdown quote={hold.quote} />
          </div>
        )}
      </div>
      <Countdown expiresAt={hold.expires_at} onExpire={onExpired} label={t('holdNotice')} />
      {service ? (
        <ServiceDetailsForm
          catalog={catalog}
          service={service}
          quote={hold.quote ?? null}
          submitting={confirm.submitting}
          serverErrors={confirm.serverErrors}
          formError={confirm.formError}
          onSubmit={(d) => confirm.submit(holdToken, d)}
        />
      ) : (
        <EmptyState title={t('serviceGone')} />
      )}
    </div>
  );
}
