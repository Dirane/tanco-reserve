'use client';
import { useMemo, useState } from 'react';
import { DateTime } from 'luxon';
import { CalendarRange, ChevronLeft, ChevronRight, ListPlus, UserRound, Users } from 'lucide-react';
import { cityFromZone, formatDateTime, formatLongDate, formatTime, todayIn } from '@/lib/format';
import type { PublicService, PublicSession, UniversalCatalog } from '@/lib/types-public';
import { Button, ErrorState, Skeleton, cn } from '@/components/ui';
import { LiveAnnouncer, QuantityStepper } from './parts';
import { groupByLocalDate, plusDays, weekStart, weekWindow } from './lib/dates';
import { clamp } from './lib/duration';
import { useSessions } from './lib/hooks';
import { instructorName, seatsShare } from './lib/sessions';
import { usePublicT } from './lib/i18n';
import { previewQuote } from './lib/price';
import type { Selection } from './lib/selection';
import type { WaitlistContext } from './ServiceSlotPicker';
import { useServiceLabels } from './lib/useLabels';

export function SessionPicker({
  catalog,
  service,
  selectedKey,
  onSelection,
  onWaitlist,
  mode = 'book',
  initial,
  headingLevel = 2,
}: {
  catalog: UniversalCatalog;
  service: PublicService;
  selectedKey: string | null;
  onSelection: (s: Selection | null) => void;
  onWaitlist?: (ctx: WaitlistContext) => void;
  mode?: 'book' | 'reschedule';
  initial?: { date?: string; quantity?: number };
  headingLevel?: 2 | 3;
}) {
  const t = usePublicT('svc.sessions');
  const labels = useServiceLabels();
  const zone = catalog.restaurant.time_zone;
  const today = todayIn(zone);
  const lastDay = plusDays(today, service.max_days_ahead);
  const maxQty = Math.max(1, service.max_quantity);
  const H = headingLevel === 2 ? 'h2' : 'h3';
  const [anchor, setAnchor] = useState(() => (initial?.date && initial.date >= today ? initial.date : today));
  const [quantity, setQuantity] = useState(() => clamp(initial?.quantity ?? 1, 1, maxQty));
  const win = weekWindow(anchor, today, service.max_days_ahead);
  const q = useSessions({ tenant: catalog.restaurant.slug, serviceId: service.id, from: win.from, to: win.to, quantity, enabled: catalog.restaurant.status === 'LIVE' });
  const sessions = useMemo(() => [...(q.data?.sessions ?? [])].sort((a, b) => a.start.localeCompare(b.start)), [q.data]);
  const groups = useMemo(() => groupByLocalDate(sessions, zone), [sessions, zone]);
  const canPrev = win.weekOf > weekStart(today);
  const canNext = plusDays(win.weekOf, 7) <= lastDay;

  const weekLabel = t('weekOf', {
    from: DateTime.fromISO(win.from).toFormat('LLL d'),
    to: DateTime.fromISO(win.to).toFormat('LLL d'),
  });

  const move = (days: number) => {
    setAnchor(plusDays(win.weekOf, days));
    onSelection(null);
  };

  const pick = (s: PublicSession) => {
    const when = formatDateTime(s.start, zone);
    const instructor = instructorName(s);
    onSelection({
      model: 'CAPACITY_SESSION',
      key: s.id,
      holdBody: { session_id: s.id, quantity },
      rescheduleBody: { session_id: s.id },
      quote: previewQuote(service, { quantity }),
      quantity,
      when,
      detail: [`${formatTime(s.start, zone)} – ${formatTime(s.end, zone)}`, labels.quantity('CAPACITY_SESSION', quantity)].join(' · '),
      staff: instructor,
      announce: t('selectedAnnounce', { when }),
    });
  };

  const announce = q.isPending || q.isPlaceholderData ? '' : t('countAnnounce', { count: sessions.length, week: weekLabel });

  return (
    <div className="flex min-w-0 flex-col gap-7">
      {mode === 'book' && maxQty > 1 && (
        <QuantityStepper
          label={t('seatsLabel')}
          value={quantity}
          min={1}
          max={maxQty}
          onChange={(n) => {
            setQuantity(clamp(n, 1, maxQty));
            onSelection(null);
          }}
          format={(n) => labels.quantity('CAPACITY_SESSION', n)}
          hint={t('maxSeats', { max: maxQty })}
        />
      )}
      {mode === 'reschedule' && quantity > 1 && (
        <p className="flex items-center gap-2 text-sm text-ink-muted">
          <Users size={16} aria-hidden="true" />
          {t('keepsSeats', { seats: labels.quantity('CAPACITY_SESSION', quantity) })}
        </p>
      )}

      <section aria-labelledby={`week-${service.id}`} className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <H id={`week-${service.id}`} className="flex items-center gap-2 text-base font-semibold">
            <CalendarRange size={18} aria-hidden="true" className="text-accent" />
            {weekLabel}
          </H>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => move(-7)} disabled={!canPrev} aria-label={t('prevWeek')}>
              <ChevronLeft size={18} aria-hidden="true" />
              <span className="hidden sm:inline">{t('prev')}</span>
            </Button>
            <Button variant="secondary" onClick={() => move(7)} disabled={!canNext} aria-label={t('nextWeek')}>
              <span className="hidden sm:inline">{t('next')}</span>
              <ChevronRight size={18} aria-hidden="true" />
            </Button>
          </div>
        </div>
        <p className="text-[13px] text-ink-muted">{t('timesShownIn', { city: cityFromZone(zone) })}</p>
        <LiveAnnouncer message={announce} />

        {q.isPending ? (
          <div className="flex flex-col gap-2" aria-busy="true" aria-label={t('loading')}>
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-20" />
            ))}
          </div>
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} title={t('error')} />
        ) : groups.length === 0 ? (
          <div role="status" className="rounded-2xl border border-dashed border-line-strong bg-surface px-5 py-6 text-center">
            <p className="font-semibold text-ink">{t('emptyTitle')}</p>
            <p className="mt-1 text-sm text-ink-muted">{t('emptyBody')}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {canNext && (
                <Button variant="secondary" onClick={() => move(7)}>
                  {t('nextWeek')}
                </Button>
              )}
              {onWaitlist && mode === 'book' && (
                <Button variant="accent" onClick={() => onWaitlist({ date: win.from, quantity })}>
                  <ListPlus size={17} aria-hidden="true" />
                  {t('joinWaitlist')}
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className={cn('flex flex-col gap-5', q.isPlaceholderData && 'opacity-60')} aria-busy={q.isPlaceholderData || undefined}>
            {groups.map((g) => (
              <div key={g.date} role="group" aria-label={formatLongDate(g.date)}>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-subtle">{formatLongDate(g.date)}</p>
                <ul className="flex flex-col gap-2">
                  {g.items.map((s) => (
                    <li key={s.id}>
                      <SessionRow
                        session={s}
                        zone={zone}
                        quantity={quantity}
                        selected={selectedKey === s.id}
                        onPick={() => pick(s)}
                        onWaitlist={onWaitlist && mode === 'book' ? () => onWaitlist({ date: g.date, quantity, sessionId: s.id, sessionLabel: formatDateTime(s.start, zone) }) : undefined}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function SessionRow({
  session: s,
  zone,
  quantity,
  selected,
  onPick,
  onWaitlist,
}: {
  session: PublicSession;
  zone: string;
  quantity: number;
  selected: boolean;
  onPick: () => void;
  onWaitlist?: () => void;
}) {
  const t = usePublicT('svc.sessions');
  const cancelled = s.status === 'CANCELLED';
  const full = !cancelled && s.remaining <= 0;
  const tooFew = !cancelled && !full && s.remaining < quantity;
  const bookable = s.bookable && !cancelled && !full && !tooFew;
  const share = seatsShare(s.remaining, s.capacity);
  const instructor = instructorName(s);
  const time = `${formatTime(s.start, zone)} – ${formatTime(s.end, zone)}`;
  const seatsText = cancelled ? t('cancelled') : full ? t('full') : t('seatsLeft', { remaining: s.remaining, capacity: s.capacity });
  return (
    <div
      className={cn(
        'flex flex-col gap-3 rounded-2xl border bg-surface p-4 sm:flex-row sm:items-center',
        selected ? 'border-accent ring-2 ring-accent/30' : 'border-line',
        (cancelled || full) && 'bg-surface-muted',
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="tabular text-[15px] font-semibold text-ink">{time}</p>
        {instructor && (
          <p className="mt-0.5 flex items-center gap-1.5 text-sm text-ink-muted">
            <UserRound size={14} aria-hidden="true" />
            {t('with', { name: instructor })}
          </p>
        )}
        <div className="mt-2 flex items-center gap-2">
          <div
            role="meter"
            aria-label={t('seatsMeter')}
            aria-valuemin={0}
            aria-valuemax={Math.max(1, s.capacity)}
            aria-valuenow={Math.max(0, s.remaining)}
            aria-valuetext={seatsText}
            className="h-2 w-28 overflow-hidden rounded-full bg-line"
          >
            <div className={cn('h-full rounded-full', share <= 0.2 ? 'bg-warning' : 'bg-success')} style={{ width: `${Math.round(share * 100)}%` }} />
          </div>
          <span className={cn('text-[13px] font-medium', full || cancelled ? 'text-danger' : share <= 0.2 ? 'text-warning' : 'text-ink-muted')}>{seatsText}</span>
        </div>
        {tooFew && <p className="mt-1 text-[13px] text-warning">{t('onlyLeft', { count: s.remaining })}</p>}
      </div>
      {full ? (
        onWaitlist ? (
          <Button variant="secondary" onClick={onWaitlist} aria-label={t('fullWaitlistFor', { time })}>
            <ListPlus size={17} aria-hidden="true" />
            {t('fullWaitlist')}
          </Button>
        ) : null
      ) : (
        <Button
          variant={selected ? 'accent' : 'secondary'}
          onClick={onPick}
          disabled={!bookable}
          aria-pressed={selected}
          aria-label={selected ? t('selectedFor', { time }) : t('selectFor', { time })}
          className="sm:min-w-28"
        >
          {selected ? t('selected') : t('select')}
        </Button>
      )}
    </div>
  );
}
