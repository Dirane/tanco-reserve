'use client';
import { BadgeCheck, CalendarDays, Check, CircleDashed, Clock, CreditCard, Hash, LogIn, LogOut, MapPin, Package, UserRound, XCircle } from 'lucide-react';
import { formatDate, formatMoney, formatTime } from '@/lib/format';
import type { PublicServiceBooking, ServiceModel } from '@/lib/types-public';
import { StatusChip, cn } from '@/components/ui';
import { SummaryList } from '../SummaryList';
import { QuoteBreakdown } from './QuoteSummary';
import { usePublicT } from './lib/i18n';
import { timelineSteps } from './lib/timeline';
import { useServiceLabels } from './lib/useLabels';
import { OccasionBadge } from '../OccasionBadge';

export function StatusTimeline({ booking, approval }: { booking: PublicServiceBooking; approval: boolean }) {
  const t = usePublicT('svc.timeline');
  const payment = !!booking.deposit || (booking.quote?.due_now_minor ?? 0) > 0;
  const steps = timelineSteps(booking.status, { payment, approval });
  return (
    <section aria-labelledby="timeline-heading" className="rounded-2xl border border-line bg-surface p-5">
      <h2 id="timeline-heading" className="mb-3 text-base font-semibold">
        {t('heading')}
      </h2>
      <ol className="flex flex-col gap-3">
        {steps.map((s) => {
          const Icon = s.state === 'done' ? Check : s.state === 'failed' ? XCircle : s.state === 'current' ? Clock : CircleDashed;
          return (
            <li key={s.key} className="flex items-center gap-3" aria-current={s.state === 'current' ? 'step' : undefined}>
              <span
                aria-hidden="true"
                className={cn(
                  'flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
                  s.state === 'done' && 'bg-success-soft text-success',
                  s.state === 'current' && 'bg-warning-soft text-warning',
                  s.state === 'failed' && 'bg-danger-soft text-danger',
                  s.state === 'todo' && 'border border-dashed border-line-strong text-ink-subtle',
                )}
              >
                <Icon size={16} />
              </span>
              <span className={cn('text-sm', s.state === 'todo' ? 'text-ink-muted' : 'font-medium text-ink')}>
                {t(`steps.${s.key}`)}
                <span className="sr-only"> — {t(`states.${s.state}`)}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function ServiceBookingCard({ booking }: { booking: PublicServiceBooking & { model: ServiceModel } }) {
  const t = usePublicT('svc.booking');
  const labels = useServiceLabels();
  const zone = booking.time_zone;
  const qty = booking.quantity ?? booking.party_size;
  const stay = booking.model === 'NIGHTLY_STAY';
  const minutes = Math.round((new Date(booking.end).getTime() - new Date(booking.start).getTime()) / 60_000);
  const resources = booking.resources ?? [];
  const items = [
    ...(stay
      ? [
          { icon: LogIn, label: t('checkIn'), value: `${formatDate(booking.start, zone)} · ${formatTime(booking.start, zone)}` , wide: true },
          { icon: LogOut, label: t('checkOut'), value: `${formatDate(booking.end, zone)} · ${formatTime(booking.end, zone)}`, wide: true },
        ]
      : [
          { icon: CalendarDays, label: t('date'), value: formatDate(booking.start, zone) },
          { icon: Clock, label: t('time'), value: `${formatTime(booking.start, zone)} – ${formatTime(booking.end, zone)}` },
        ]),
    ...(!stay && minutes > 0 ? [{ icon: Clock, label: t('duration'), value: labels.duration(minutes) }] : []),
    { icon: Package, label: t('quantity'), value: labels.quantity(booking.model, qty) },
    ...(resources.length ? [{ icon: UserRound, label: t('with'), value: resources.map((r) => r.name).join(', '), wide: resources.length > 1 }] : []),
    { icon: Hash, label: t('reference'), value: <span className="tabular font-mono tracking-wide">{booking.reference}</span> },
    ...(booking.deposit
      ? [{ icon: CreditCard, label: t('payment'), value: `${formatMoney(booking.deposit.amount_minor, booking.deposit.currency)} · ${t(`paymentStatus.${booking.deposit.status === 'SUCCEEDED' || booking.deposit.status === 'REFUNDED' ? booking.deposit.status : 'PENDING'}`)}`, wide: true }]
      : []),
    ...(booking.tenant.address ? [{ icon: MapPin, label: t('address'), value: booking.tenant.address, wide: true }] : []),
  ];
  return (
    <div className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-display text-xl font-semibold">{booking.service?.name ?? booking.tenant.name}</p>
          {booking.service && <p className="text-sm text-ink-muted">{booking.tenant.name}</p>}
        </div>
        <StatusChip status={booking.status} />
      </div>
      <SummaryList items={items} />
      {booking.quote && booking.quote.lines.length > 0 && (
        <div className="mt-5 border-t border-line pt-4">
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <BadgeCheck size={16} aria-hidden="true" className="text-accent" />
            {t('price')}
          </h3>
          <QuoteBreakdown quote={booking.quote} />
        </div>
      )}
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
