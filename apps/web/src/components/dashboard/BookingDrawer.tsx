'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Mail, Phone, Repeat2 } from 'lucide-react';
import { isApiError } from '@/lib/api';
import { formatDateTime, formatMoney, inZone, localToIso } from '@/lib/format';
import type { AdminBooking, DiningTable } from '@/lib/types';
import { Alert, Badge, Button, Drawer, Input, Select, Textarea, useToast } from '@/components/ui';
import { BookingActions } from './BookingActions';
import { asItems, useAdminMutation, useAdminQuery, type ListResponse } from './hooks';
import type { UniversalBooking } from '@/lib/types-admin';
import { isServiceBooking, ServiceBookingDetails, ServiceMove } from './universal/ServiceBookingDetails';
import { StatusBadge } from './universal/status';
import { OccasionBadge } from '@/components/booking/OccasionBadge';

export function BookingDrawer({ booking, timeZone, onClose }: { booking: AdminBooking | null; timeZone: string; onClose: () => void }) {
  const t = useTranslations('dashboard.drawer');
  return (
    <Drawer
      open={!!booking}
      onClose={onClose}
      title={booking?.guest.name ?? t('title')}
      description={booking ? `${booking.reference} · ${formatDateTime(booking.start, timeZone)}` : undefined}
    >
      {booking && <DrawerBody key={`${booking.id}-${booking.version}`} booking={booking} timeZone={timeZone} />}
    </Drawer>
  );
}

function DrawerBody({ booking, timeZone }: { booking: AdminBooking; timeZone: string }) {
  const t = useTranslations('dashboard.drawer');
  const ts = useTranslations('dashboard.sources');
  const tOcc = useTranslations('occasion');
  const toast = useToast();
  const local = inZone(booking.start, timeZone);
  const [note, setNote] = useState(booking.note ?? '');
  const [move, setMove] = useState({ date: local.toISODate()!, time: local.toFormat('HH:mm'), tableId: booking.tableId ?? '', partySize: booking.partySize });
  const [moveError, setMoveError] = useState<string | null>(null);
  const service = isServiceBooking(booking as UniversalBooking);
  const tables = useAdminQuery<ListResponse<DiningTable>>(['tables'], '/v1/admin/tables', undefined, { enabled: !service });
  const tableList = asItems(tables.data).filter((x) => x.active !== false);

  const patch = useAdminMutation<Record<string, unknown>, AdminBooking>((body) => ({ path: `/v1/admin/bookings/${booking.id}`, method: 'PATCH', body }));

  const saveNote = async () => {
    try {
      await patch.mutateAsync({ note });
      toast.show(t('noteSaved'));
    } catch (e) {
      toast.show(e instanceof Error ? e.message : t('saveFailed'), 'error');
    }
  };

  const saveMove = async () => {
    setMoveError(null);
    const body: Record<string, unknown> = {};
    const start = localToIso(move.date, move.time, timeZone);
    if (new Date(start).getTime() !== new Date(booking.start).getTime()) body.start = start;
    if (move.tableId && move.tableId !== booking.tableId) body.tableId = move.tableId;
    if (move.partySize !== booking.partySize) body.partySize = move.partySize;
    if (Object.keys(body).length === 0) return;
    try {
      await patch.mutateAsync(body);
      toast.show(t('moved'));
    } catch (e) {
      setMoveError(isApiError(e, 'SLOT_UNAVAILABLE') ? t('moveConflict') : e instanceof Error ? e.message : t('saveFailed'));
    }
  };

  const editable = ['CONFIRMED', 'PENDING_PAYMENT', 'PENDING_APPROVAL', 'SEATED', 'CHECKED_IN', 'HELD'].includes(booking.status);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={booking.status} />
        <Badge>{ts(booking.source)}</Badge>
        {booking.guest.visitCount > 1 && (
          <Badge tone="brand">
            <Repeat2 size={12} aria-hidden="true" />
            {t('visits', { count: booking.guest.visitCount })}
          </Badge>
        )}
        {booking.guest.tags.map((tag) => (
          <Badge key={tag} tone="info">
            {tag}
          </Badge>
        ))}
      </div>

      {service && <ServiceBookingDetails booking={booking as UniversalBooking} timeZone={timeZone} />}
      <dl className="grid grid-cols-2 gap-4 text-sm">
        {!service && (
          <>
            <div>
              <dt className="text-ink-subtle">{t('party')}</dt>
              <dd className="font-medium">{t('guests', { count: booking.partySize })}</dd>
            </div>
            <div>
              <dt className="text-ink-subtle">{t('table')}</dt>
              <dd className="font-medium">{booking.tableName ? `${booking.tableName}${booking.areaName ? ` · ${booking.areaName}` : ''}` : t('unassigned')}</dd>
            </div>
          </>
        )}
        {booking.guest.phone && (
          <div>
            <dt className="text-ink-subtle">{t('phone')}</dt>
            <dd>
              <a className="inline-flex items-center gap-1 font-medium text-brand underline-offset-2 hover:underline" href={`tel:${booking.guest.phone}`}>
                <Phone size={13} aria-hidden="true" />
                {booking.guest.phone}
              </a>
            </dd>
          </div>
        )}
        {booking.guest.email && (
          <div className="min-w-0">
            <dt className="text-ink-subtle">{t('email')}</dt>
            <dd className="truncate">
              <a className="inline-flex items-center gap-1 font-medium text-brand underline-offset-2 hover:underline" href={`mailto:${booking.guest.email}`}>
                <Mail size={13} aria-hidden="true" />
                {booking.guest.email}
              </a>
            </dd>
          </div>
        )}
        {booking.occasion && (
          <div>
            <dt className="text-ink-subtle">{tOcc('title')}</dt>
            <dd>
              <OccasionBadge occasion={booking.occasion} />
            </dd>
          </div>
        )}
        {booking.deposit && (
          <div>
            <dt className="text-ink-subtle">{t('deposit')}</dt>
            <dd className="font-medium">
              {formatMoney(booking.deposit.amountMinor, booking.deposit.currency)} · {booking.deposit.status}
            </dd>
          </div>
        )}
      </dl>

      <section aria-labelledby="drawer-actions">
        <h3 id="drawer-actions" className="mb-2 text-sm font-semibold">
          {t('status')}
        </h3>
        <BookingActions booking={booking} />
      </section>

      <section aria-labelledby="drawer-note" className="flex flex-col gap-2">
        <h3 id="drawer-note" className="sr-only">
          {t('note')}
        </h3>
        <Textarea label={t('note')} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        <div>
          <Button variant="secondary" size="sm" className="min-h-10" onClick={saveNote} loading={patch.isPending && 'note' in (patch.variables ?? {})} disabled={note === (booking.note ?? '')}>
            {t('saveNote')}
          </Button>
        </div>
      </section>

      {editable && service && <ServiceMove booking={booking as UniversalBooking} timeZone={timeZone} />}
      {editable && !service && (
        <section aria-labelledby="drawer-move" className="flex flex-col gap-3 rounded-2xl border border-line bg-canvas p-4">
          <h3 id="drawer-move" className="text-sm font-semibold">
            {t('move')}
          </h3>
          {moveError && (
            <Alert tone="danger" live>
              {moveError}
            </Alert>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Input label={t('date')} type="date" value={move.date} onChange={(e) => setMove({ ...move, date: e.target.value })} />
            <Input label={t('time')} type="time" step={900} value={move.time} onChange={(e) => setMove({ ...move, time: e.target.value })} />
            <Select label={t('table')} value={move.tableId} onChange={(e) => setMove({ ...move, tableId: e.target.value })}>
              <option value="">{t('autoAssign')}</option>
              {tableList.map((tb) => (
                <option key={tb.id} value={tb.id}>
                  {tb.name} · {tb.areaName} ({tb.minSeats}–{tb.maxSeats})
                </option>
              ))}
            </Select>
            <Input label={t('party')} type="number" min={1} max={50} value={move.partySize} onChange={(e) => setMove({ ...move, partySize: Math.max(1, Number(e.target.value) || 1) })} />
          </div>
          <div>
            <Button size="sm" className="min-h-10" onClick={saveMove} loading={patch.isPending && !('note' in (patch.variables ?? {}))}>
              {t('saveMove')}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
