'use client';
import { useState } from 'react';
import { DateTime } from 'luxon';
import { Clock, Hourglass } from 'lucide-react';
import { isApiError } from '@/lib/api';
import { addDays, formatDateTime, formatLongDate, formatMoney, inZone, localToIso, todayIn } from '@/lib/format';
import type { AdminSession, UniversalBooking } from '@/lib/types-admin';
import { Alert, Badge, Button, Input, Select, useToast } from '@/components/ui';
import { asItems, useAdminMutation, useAdminQuery, type ListResponse } from '../hooks';
import { useDT } from './i18n';

export function isServiceBooking(b: Pick<UniversalBooking, 'model' | 'serviceId'>): boolean {
  return (!!b.model && b.model !== 'TABLE_PARTY') || !!b.serviceId;
}

export function quantityOf(b: UniversalBooking): number {
  return b.quantity ?? b.partySize;
}

/** "Haircut · Alex · Chair 2" style summary line for lists. */
export function serviceLine(b: UniversalBooking): string {
  return [b.serviceName, ...(b.resources ?? []).map((r) => r.name)].filter(Boolean).join(' · ');
}

export function ServiceBookingDetails({ booking: b, timeZone }: { booking: UniversalBooking; timeZone: string }) {
  const t = useDT('dashboard.serviceBooking');
  const tm = useDT('dashboard.models');
  const custom = Object.entries(b.customFields ?? {});
  return (
    <div className="flex flex-col gap-4">
      {b.status === 'PENDING_APPROVAL' && (
        <Alert tone="warning" title={t('pendingTitle')}>
          {b.approvalExpiresAt ? t('pendingBody', { when: formatDateTime(b.approvalExpiresAt, timeZone) }) : t('pendingBodyNoExpiry')}
        </Alert>
      )}
      {b.status === 'REJECTED' && b.rejectReason && <Alert tone="danger" title={t('rejectedTitle')}>{b.rejectReason}</Alert>}
      <dl className="grid grid-cols-2 gap-4 text-sm">
        <div className="col-span-2">
          <dt className="text-ink-subtle">{t('service')}</dt>
          <dd className="flex flex-wrap items-center gap-2 font-medium">
            {b.serviceName ?? '—'}
            {b.model && <Badge>{tm(`${b.model}.short`)}</Badge>}
          </dd>
        </div>
        {b.model === 'NIGHTLY_STAY' && b.checkIn && b.checkOut ? (
          <>
            <div>
              <dt className="text-ink-subtle">{t('checkIn')}</dt>
              <dd className="font-medium">{formatLongDate(b.checkIn)}</dd>
            </div>
            <div>
              <dt className="text-ink-subtle">{t('checkOut')}</dt>
              <dd className="font-medium">{formatLongDate(b.checkOut)}</dd>
            </div>
          </>
        ) : (
          <div className="col-span-2">
            <dt className="text-ink-subtle">{t('when')}</dt>
            <dd className="flex items-center gap-1 font-medium">
              <Clock size={13} aria-hidden="true" />
              {formatDateTime(b.start, timeZone)} – {inZone(b.end, timeZone).toFormat('h:mm a')}
            </dd>
          </div>
        )}
        <div>
          <dt className="text-ink-subtle">{t(b.model === 'NIGHTLY_STAY' ? 'rooms' : b.model === 'RESOURCE_WINDOW' ? 'units' : 'quantity')}</dt>
          <dd className="font-medium">{quantityOf(b)}</dd>
        </div>
        <div>
          <dt className="text-ink-subtle">{t('resources')}</dt>
          <dd className="font-medium">{(b.resources ?? []).length ? b.resources!.map((r) => r.name).join(', ') : t('noResources')}</dd>
        </div>
        {b.quote && (
          <div className="col-span-2">
            <dt className="text-ink-subtle">{t('price')}</dt>
            <dd className="font-medium">
              {formatMoney(b.quote.total_minor, b.quote.currency)}
              {b.quote.due_now_minor > 0 && <span className="font-normal text-ink-muted"> · {t('dueNow', { amount: formatMoney(b.quote.due_now_minor, b.quote.currency) })}</span>}
            </dd>
          </div>
        )}
      </dl>
      {custom.length > 0 && (
        <section aria-labelledby="drawer-intake" className="rounded-2xl border border-line bg-canvas p-4">
          <h3 id="drawer-intake" className="mb-2 text-sm font-semibold">
            {t('intake')}
          </h3>
          <dl className="grid gap-2 text-sm">
            {custom.map(([k, v]) => (
              <div key={k} className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2">
                <dt className="text-ink-subtle">{k.replace(/_/g, ' ')}</dt>
                <dd className="break-words font-medium">{typeof v === 'boolean' ? (v ? t('yes') : t('no')) : String(v)}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </div>
  );
}

/** Reschedule a service booking (PATCH /v1/admin/bookings/{id}); the API never allows conflicts. */
export function ServiceMove({ booking: b, timeZone }: { booking: UniversalBooking; timeZone: string }) {
  const t = useDT('dashboard.serviceBooking');
  const toast = useToast();
  const local = inZone(b.start, timeZone);
  const [date, setDate] = useState(local.toISODate()!);
  const [time, setTime] = useState(local.toFormat('HH:mm'));
  const [checkIn, setCheckIn] = useState(b.checkIn ?? local.toISODate()!);
  const [checkOut, setCheckOut] = useState(b.checkOut ?? addDays(local.toISODate()!, 1));
  const [sessionId, setSessionId] = useState(b.sessionId ?? '');
  const [error, setError] = useState<string | null>(null);
  const today = todayIn(timeZone);
  const sessions = useAdminQuery<ListResponse<AdminSession>>(['sessions', 'move', b.serviceId], '/v1/admin/sessions', { from: today, to: addDays(today, 30), serviceId: b.serviceId ?? undefined }, {
    enabled: b.model === 'CAPACITY_SESSION' && !!b.serviceId,
  });
  const patch = useAdminMutation<Record<string, unknown>>((body) => ({ path: `/v1/admin/bookings/${b.id}`, method: 'PATCH', body }));

  const save = async () => {
    setError(null);
    let body: Record<string, unknown>;
    if (b.model === 'NIGHTLY_STAY') {
      if (checkOut <= checkIn) return setError(t('errors.stayOrder'));
      body = { checkIn, checkOut };
    } else if (b.model === 'CAPACITY_SESSION') {
      if (!sessionId || sessionId === b.sessionId) return;
      body = { sessionId };
    } else body = { start: localToIso(date, time, timeZone) };
    try {
      await patch.mutateAsync(body);
      toast.show(t('moved'));
    } catch (e) {
      setError(isApiError(e, 'SLOT_UNAVAILABLE') ? t('errors.conflict') : e instanceof Error ? e.message : t('errors.generic'));
    }
  };

  return (
    <section aria-labelledby="drawer-move" className="flex flex-col gap-3 rounded-2xl border border-line bg-canvas p-4">
      <h3 id="drawer-move" className="text-sm font-semibold">
        {t('move')}
      </h3>
      {error && (
        <Alert tone="danger" live>
          {error}
        </Alert>
      )}
      {b.model === 'NIGHTLY_STAY' ? (
        <div className="grid grid-cols-2 gap-3">
          <Input label={t('checkIn')} type="date" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} />
          <Input label={t('checkOut')} type="date" value={checkOut} min={addDays(checkIn, 1)} onChange={(e) => setCheckOut(e.target.value)} />
        </div>
      ) : b.model === 'CAPACITY_SESSION' ? (
        <Select label={t('session')} value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
          {asItems(sessions.data)
            .filter((s) => s.status !== 'CANCELLED')
            .map((s) => (
              <option key={s.id} value={s.id}>
                {DateTime.fromISO(s.startAt).setZone(timeZone).toFormat('ccc d LLL, h:mm a')} · {t('seatsLeft', { count: Math.max(0, s.capacity - (s.booked ?? 0)) })}
              </option>
            ))}
          {b.sessionId && !asItems(sessions.data).some((s) => s.id === b.sessionId) && <option value={b.sessionId}>{formatDateTime(b.start, timeZone)}</option>}
        </Select>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Input label={t('date')} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <Input label={t('time')} type="time" step={300} value={time} onChange={(e) => setTime(e.target.value)} />
        </div>
      )}
      <p className="flex items-center gap-1.5 text-xs text-ink-muted">
        <Hourglass size={12} aria-hidden="true" />
        {t('moveHint')}
      </p>
      <div>
        <Button size="sm" className="min-h-11" onClick={save} loading={patch.isPending}>
          {t('saveMove')}
        </Button>
      </div>
    </section>
  );
}
