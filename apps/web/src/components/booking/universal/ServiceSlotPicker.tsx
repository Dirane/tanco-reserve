'use client';
import { useMemo, useState } from 'react';
import { Clock, Hourglass, ListPlus, UserRound, Users } from 'lucide-react';
import { isApiError } from '@/lib/api';
import { cityFromZone, formatDateTime, formatLongDate, formatTime, todayIn } from '@/lib/format';
import type { PublicService, ServiceAvailability, ServiceReason, ServiceSlot, UniversalCatalog } from '@/lib/types-public';
import { Alert, Button, ErrorState, Skeleton, cn } from '@/components/ui';
import { DateStrip, LiveAnnouncer, QuantityStepper, SectionTitle, chip, chipDisabled, chipOff, chipOn } from './parts';
import { clampDate, dateStrip, plusDays } from './lib/dates';
import { clamp, durationOptions } from './lib/duration';
import { useServiceAvailability } from './lib/hooks';
import { usePublicT } from './lib/i18n';
import { previewQuote } from './lib/price';
import type { Selection } from './lib/selection';
import { useServiceLabels } from './lib/useLabels';

export interface SlotPickerInitial {
  date?: string;
  quantity?: number;
  durationMinutes?: number;
  resourceId?: string;
}

export interface WaitlistContext {
  date: string;
  quantity: number;
  sessionId?: string;
  sessionLabel?: string;
}

/** Selection for a TIME_SLOT / RESOURCE_WINDOW slot. Pure so 409 alternatives can reuse it. */
export function buildSlotSelection(
  service: PublicService,
  zone: string,
  slot: Pick<ServiceSlot, 'start' | 'end' | 'quote'>,
  ctx: { quantity: number; durationMinutes: number; resourceId?: string | null; staffName?: string | null },
  labels: { duration: (m: number) => string; quantity: (model: PublicService['model'], n: number) => string },
  announce: (when: string) => string,
): Selection {
  const window = service.model === 'RESOURCE_WINDOW';
  const when = formatDateTime(slot.start, zone);
  const detailParts = [labels.duration(ctx.durationMinutes), `${formatTime(slot.start, zone)} – ${formatTime(slot.end, zone)}`];
  if (window || ctx.quantity > 1) detailParts.push(labels.quantity(service.model, ctx.quantity));
  return {
    model: service.model,
    key: slot.start,
    holdBody: {
      start: slot.start,
      quantity: ctx.quantity,
      ...(window ? { duration_minutes: ctx.durationMinutes } : {}),
      ...(ctx.resourceId ? { resource_id: ctx.resourceId } : {}),
    },
    rescheduleBody: { start: slot.start, ...(window ? { duration_minutes: ctx.durationMinutes } : {}) },
    quote: slot.quote ?? previewQuote(service, { quantity: ctx.quantity, durationMinutes: ctx.durationMinutes }),
    quantity: ctx.quantity,
    when,
    detail: detailParts.join(' · '),
    staff: ctx.staffName ?? null,
    announce: announce(when),
  };
}

export function ServiceSlotPicker({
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
  initial?: SlotPickerInitial;
  headingLevel?: 2 | 3;
}) {
  const t = usePublicT('svc.picker');
  const labels = useServiceLabels();
  const zone = catalog.restaurant.time_zone;
  const today = todayIn(zone);
  const lastDay = plusDays(today, service.max_days_ahead);
  const isWindow = service.model === 'RESOURCE_WINDOW';
  const durations = useMemo(() => durationOptions(service.duration_minutes, service.max_duration_minutes), [service.duration_minutes, service.max_duration_minutes]);
  const maxQty = Math.max(1, service.max_quantity);
  const showQty = mode === 'book' && maxQty > 1;
  const showStaff = mode === 'book' && service.model === 'TIME_SLOT' && service.staff.length > 0;
  const H = headingLevel === 2 ? 'h2' : 'h3';

  const [date, setDate] = useState(() => clampDate(initial?.date ?? today, today, lastDay));
  const [staffId, setStaffId] = useState(initial?.resourceId ?? '');
  const [quantity, setQuantity] = useState(() => clamp(initial?.quantity ?? 1, 1, maxQty));
  const [duration, setDuration] = useState(() => (initial?.durationMinutes && durations.includes(initial.durationMinutes) ? initial.durationMinutes : service.duration_minutes));

  const days = useMemo(() => dateStrip(today, service.max_days_ahead), [today, service.max_days_ahead]);
  const availability = useServiceAvailability({
    tenant: catalog.restaurant.slug,
    serviceId: service.id,
    date,
    quantity,
    resourceId: staffId || null,
    durationMinutes: isWindow ? duration : null,
    enabled: catalog.restaurant.status === 'LIVE',
  });

  // Any change of the search clears the chosen slot.
  const clear = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    onSelection(null);
  };

  const staffName = service.staff.find((s) => s.id === staffId)?.name ?? null;
  const pick = (slot: ServiceSlot) =>
    onSelection(
      buildSlotSelection(service, zone, slot, { quantity, durationMinutes: isWindow ? duration : service.duration_minutes, resourceId: staffId || null, staffName }, labels, (when) =>
        t('selectedAnnounce', { when }),
      ),
    );

  const slots = availability.data?.slots ?? [];
  const announce = availability.isPending
    ? ''
    : availability.data
      ? slots.length
        ? t('slotsAnnounce', { count: slots.length, date: formatLongDate(date) })
        : t('noSlotsAnnounce', { date: formatLongDate(date) })
      : '';

  return (
    <div className="flex min-w-0 flex-col gap-7">
      {showStaff && (
        <fieldset className="flex min-w-0 flex-col">
          <SectionTitle as="legend" icon={UserRound}>
            {t('staffLabel')}
          </SectionTitle>
          <div className="flex flex-wrap gap-2">
            {[{ id: '', name: t('anyStaff') }, ...service.staff].map((s) => (
              <button
                key={s.id || 'any'}
                type="button"
                aria-pressed={staffId === s.id}
                onClick={() => clear(setStaffId)(s.id)}
                className={cn(chip, 'px-4', staffId === s.id ? chipOn : chipOff)}
              >
                {s.name}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {(showQty || (isWindow && durations.length > 1)) && (
        <div className="flex flex-wrap gap-6">
          {isWindow && durations.length > 1 && (
            <QuantityStepper
              label={t('durationLabel')}
              value={durations.indexOf(duration) + 1}
              min={1}
              max={durations.length}
              onChange={(i) => clear(setDuration)(durations[clamp(i, 1, durations.length) - 1]!)}
              format={(i) => labels.duration(durations[i - 1] ?? service.duration_minutes)}
              hint={service.max_duration_minutes ? t('durationHint', { max: labels.duration(service.max_duration_minutes) }) : undefined}
            />
          )}
          {showQty && (
            <QuantityStepper
              label={isWindow ? t('unitsLabel') : t('peopleLabel')}
              value={quantity}
              min={1}
              max={maxQty}
              onChange={(n) => clear(setQuantity)(clamp(n, 1, maxQty))}
              format={(n) => labels.quantity(service.model, n)}
              hint={t('maxQuantity', { max: maxQty })}
            />
          )}
        </div>
      )}
      {mode === 'reschedule' && (isWindow || quantity > 1) && (
        <p className="flex items-center gap-2 text-sm text-ink-muted">
          <Users size={16} aria-hidden="true" />
          {t('keepsQuantity', { quantity: labels.quantity(service.model, quantity) })}
        </p>
      )}

      <DateStrip days={days} value={date} today={today} lastDay={lastDay} onChange={clear(setDate)} legend={t('dateLabel')} />

      <section aria-labelledby={`times-${service.id}`} className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <H id={`times-${service.id}`} className="flex items-center gap-2 text-base font-semibold">
            <Clock size={18} aria-hidden="true" className="text-accent" />
            {isWindow ? t('startTimesFor', { date: formatLongDate(date) }) : t('timesFor', { date: formatLongDate(date) })}
          </H>
          <p className="text-[13px] text-ink-muted">{t('timesShownIn', { city: cityFromZone(zone) })}</p>
        </div>
        <LiveAnnouncer message={announce} />
        {availability.isPending ? (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4" aria-busy="true" aria-label={t('loadingTimes')}>
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : availability.isError ? (
          isApiError(availability.error, 'RESTAURANT_NOT_LIVE') ? (
            <Alert tone="info" title={t('notLiveTitle')} />
          ) : (
            <ErrorState error={availability.error} onRetry={() => availability.refetch()} title={t('timesError')} />
          )
        ) : slots.length === 0 || availability.data.reason ? (
          <NoSlots
            data={availability.data}
            service={service}
            canNextDay={date < lastDay}
            onNextDay={() => clear(setDate)(plusDays(date, 1))}
            onWaitlist={onWaitlist && mode === 'book' ? () => onWaitlist({ date, quantity }) : undefined}
          />
        ) : (
          <SlotGrid slots={slots} selectedKey={selectedKey} onPick={pick} showRemaining={isWindow} />
        )}
      </section>
    </div>
  );
}

function SlotGrid({ slots, selectedKey, onPick, showRemaining }: { slots: ServiceSlot[]; selectedKey: string | null; onPick: (s: ServiceSlot) => void; showRemaining: boolean }) {
  const t = usePublicT('svc.picker');
  return (
    <div role="group" aria-label={t('times')} className="grid grid-cols-3 gap-2 sm:grid-cols-4">
      {slots.map((s) => {
        const on = selectedKey === s.start;
        const full = s.remaining <= 0;
        return (
          <button
            key={s.start}
            type="button"
            onClick={() => onPick(s)}
            disabled={full}
            aria-pressed={on}
            className={cn(chip, 'tabular flex min-h-12 flex-col items-center justify-center px-2 py-1 text-base font-semibold', full ? chipDisabled : on ? chipOn : chipOff)}
          >
            <span>{s.label_local}</span>
            {showRemaining && !full && <span className={cn('text-[11px] font-medium', on ? 'text-accent-ink' : 'text-ink-muted')}>{t('left', { count: s.remaining })}</span>}
            {full && <span className="text-[11px] font-medium no-underline">{t('full')}</span>}
          </button>
        );
      })}
    </div>
  );
}

const REASON_KEYS: Record<ServiceReason | 'FULL', true> = {
  OUTSIDE_BOOKING_WINDOW: true,
  CLOSED: true,
  NO_RESOURCES: true,
  QUANTITY_TOO_LARGE: true,
  INVALID_DURATION: true,
  INVALID_DATES: true,
  MIN_NIGHTS: true,
  MAX_NIGHTS: true,
  FULLY_BOOKED: true,
  FULL: true,
};

export function reasonKey(reason: string | null | undefined): ServiceReason | 'FULL' {
  return reason && reason in REASON_KEYS ? (reason as ServiceReason) : 'FULL';
}

/** Empty / closed state with the reason, "Try the next day" and "Join the waitlist". */
export function NoSlots({
  data,
  service,
  canNextDay,
  onNextDay,
  onWaitlist,
}: {
  data: Pick<ServiceAvailability, 'reason'>;
  service: PublicService;
  canNextDay: boolean;
  onNextDay?: () => void;
  onWaitlist?: () => void;
}) {
  const t = usePublicT('svc.reasons');
  const labels = useServiceLabels();
  const reason = reasonKey(data.reason);
  const body = t(reason, {
    days: service.max_days_ahead,
    max: service.max_quantity,
    min: service.min_nights,
    maxNights: service.max_nights,
    duration: labels.duration(service.max_duration_minutes ?? service.duration_minutes),
  });
  const waitlistable = reason === 'FULL' || reason === 'FULLY_BOOKED';
  const showNext = canNextDay && onNextDay && reason !== 'OUTSIDE_BOOKING_WINDOW' && reason !== 'QUANTITY_TOO_LARGE';
  return (
    <div className="rounded-2xl border border-dashed border-line-strong bg-surface px-5 py-6 text-center" role="status">
      <p className="flex items-center justify-center gap-2 font-semibold text-ink">
        <Hourglass size={16} aria-hidden="true" className="text-ink-muted" />
        {t(`title_${reason}`)}
      </p>
      <p className="mt-1 text-sm text-ink-muted">{body}</p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {showNext && (
          <Button variant="secondary" onClick={onNextDay}>
            {t('tryNextDay')}
          </Button>
        )}
        {waitlistable && onWaitlist && (
          <Button variant="accent" onClick={onWaitlist}>
            <ListPlus size={17} aria-hidden="true" />
            {t('joinWaitlist')}
          </Button>
        )}
      </div>
    </div>
  );
}
