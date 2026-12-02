'use client';
import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { CalendarDays, CalendarPlus, CheckCircle2, Clock, CreditCard, Hash, MapPin, Settings2, Users } from 'lucide-react';
import { buildUrl, isApiError } from '@/lib/api';
import { formatDate, formatMoney, formatTime } from '@/lib/format';
import type { PublicBooking } from '@/lib/types';
import { isServiceBooking } from '@/lib/types-public';
import { Alert, EmptyState, ErrorState, LinkButton, PageSpinner, StatusChip } from '@/components/ui';
import { useEmbed } from './BookingShell';
import { usePublicBooking } from './hooks';
import { SummaryList } from './SummaryList';
import { ServiceConfirmation } from './universal/ServiceConfirmation';
import { postToParent } from './universal/lib/embed';
import { OccasionBadge } from './OccasionBadge';

export function BookingSummaryCard({ booking }: { booking: PublicBooking }) {
  const t = useTranslations('booking.confirmed');
  const zone = booking.time_zone;
  return (
    <div className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="font-display text-xl font-semibold">{booking.tenant.name}</p>
        <StatusChip status={booking.status} />
      </div>
      <SummaryList
        items={[
          { icon: CalendarDays, label: t('date'), value: formatDate(booking.start, zone) },
          { icon: Clock, label: t('time'), value: formatTime(booking.start, zone) },
          { icon: Users, label: t('party'), value: t('guests', { count: booking.party_size }) },
          { icon: Hash, label: t('reference'), value: <span className="tabular font-mono tracking-wide">{booking.reference}</span> },
          ...(booking.deposit
            ? [{ icon: CreditCard, label: t('deposit'), value: `${formatMoney(booking.deposit.amount_minor, booking.deposit.currency)} · ${t(`depositStatus.${booking.deposit.status === 'SUCCEEDED' || booking.deposit.status === 'REFUNDED' ? booking.deposit.status : 'PENDING'}`)}`, wide: true }]
            : []),
          ...(booking.tenant.address ? [{ icon: MapPin, label: t('address'), value: booking.tenant.address, wide: true }] : []),
        ]}
      />
      {booking.occasion && <OccasionBadge occasion={booking.occasion} className="mt-4 px-3 py-1 text-sm" />}
      {booking.note && (
        <p className="mt-4 rounded-xl bg-surface-muted px-4 py-3 text-sm text-ink-muted">
          <span className="font-medium text-ink">{t('note')}: </span>
          {booking.note}
        </p>
      )}
    </div>
  );
}

export function Confirmation({ token }: { token: string }) {
  const t = useTranslations('booking.confirmed');
  const { href, embed } = useEmbed();
  const q = usePublicBooking(token, { pollWhilePending: true });
  const status = q.data?.status;
  const reference = q.data?.reference;

  // Tell the host page (widget) that the booking finished, once per status.
  useEffect(() => {
    if (embed && status && reference) postToParent({ type: 'tanco:booking', status, reference });
  }, [embed, status, reference]);

  if (!token) return <EmptyState title={t('missingTitle')} description={t('missingBody')} />;
  if (q.isPending) return <PageSpinner label={t('loading')} />;
  if (q.isError) {
    if (isApiError(q.error, 'NOT_FOUND')) return <EmptyState title={t('missingTitle')} description={t('missingBody')} />;
    return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  }
  const b = q.data;
  if (isServiceBooking(b)) return <ServiceConfirmation token={token} booking={b} />;
  const pending = b.status === 'PENDING_PAYMENT';
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col items-center gap-3 pt-2 text-center">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-accent-soft text-accent">
          <CheckCircle2 size={34} aria-hidden="true" />
        </span>
        <h1 className="font-display text-3xl font-semibold" tabIndex={-1}>
          {pending ? t('pendingTitle') : t('title')}
        </h1>
        <p className="max-w-md text-ink-muted">{pending ? t('pendingBody') : t('body', { name: b.guest_name.split(' ')[0] ?? b.guest_name })}</p>
      </div>
      <BookingSummaryCard booking={b} />
      {pending && <Alert tone="warning">{t('pendingAlert')}</Alert>}
      <div className="grid gap-3 sm:grid-cols-2">
        <LinkButton href={buildUrl(`/v1/public/bookings/${encodeURIComponent(token)}/ics`)} variant="accent" size="lg" external download>
          <CalendarPlus size={18} aria-hidden="true" />
          {t('addToCalendar')}
        </LinkButton>
        <LinkButton href={href(`/manage/${encodeURIComponent(token)}`)} variant="secondary" size="lg">
          <Settings2 size={18} aria-hidden="true" />
          {t('manage')}
        </LinkButton>
      </div>
      <p className="text-center text-sm text-ink-muted">{t('emailNote')}</p>
    </div>
  );
}
