'use client';
import { useState } from 'react';
import { Armchair, Check, CheckCheck, LogIn, UserX, X, XCircle } from 'lucide-react';
import { NO_SHOW_GRACE_MINUTES } from '@tanco/shared';
import type { AdminBooking, ReservationStatus } from '@/lib/types';
import type { UniversalBooking } from '@/lib/types-admin';
import { Button, Dialog, Textarea, useToast } from '@/components/ui';
import { useStatusChange } from './hooks';
import { useDT } from './universal/i18n';

/** Restaurant bookings (TABLE_PARTY) keep the Phase 1 actions. */
const TABLE_ACTIONS: Partial<Record<ReservationStatus, ReservationStatus[]>> = {
  CONFIRMED: ['SEATED', 'NO_SHOW', 'CANCELLED'],
  PENDING_PAYMENT: ['CANCELLED'],
  HELD: ['CANCELLED'],
  SEATED: ['COMPLETED'],
};

/** Service bookings: approvals and check-in (docs/universal-design.md §4). */
const SERVICE_ACTIONS: Partial<Record<ReservationStatus, ReservationStatus[]>> = {
  PENDING_APPROVAL: ['CONFIRMED', 'REJECTED'],
  CONFIRMED: ['CHECKED_IN', 'NO_SHOW', 'CANCELLED'],
  PENDING_PAYMENT: ['CANCELLED'],
  HELD: ['CANCELLED'],
  CHECKED_IN: ['COMPLETED'],
  SEATED: ['COMPLETED'],
};

export function actionsFor(booking: Pick<UniversalBooking, 'status' | 'model' | 'serviceId'>): ReservationStatus[] {
  const service = (booking.model && booking.model !== 'TABLE_PARTY') || !!booking.serviceId;
  // A PENDING_APPROVAL booking can be approved whatever its model.
  if (booking.status === 'PENDING_APPROVAL') return SERVICE_ACTIONS.PENDING_APPROVAL!;
  return (service ? SERVICE_ACTIONS : TABLE_ACTIONS)[booking.status] ?? [];
}

const ICONS = { SEATED: Armchair, CHECKED_IN: LogIn, COMPLETED: CheckCheck, NO_SHOW: UserX, CANCELLED: XCircle, CONFIRMED: Check, REJECTED: X } as const;
const PRIMARY: ReservationStatus[] = ['SEATED', 'CHECKED_IN', 'COMPLETED', 'CONFIRMED'];

export function BookingActions({ booking, compact, onDone }: { booking: AdminBooking; compact?: boolean; onDone?: (b: AdminBooking) => void }) {
  const t = useDT('dashboard.actions');
  const toast = useToast();
  const mutation = useStatusChange();
  const [dialog, setDialog] = useState<'CANCELLED' | 'REJECTED' | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [pending, setPending] = useState<ReservationStatus | null>(null);
  const actions = actionsFor(booking as UniversalBooking);
  if (actions.length === 0) return null;

  // eslint-disable-next-line react-hooks/purity -- render-time clock check is intentional (refetched every 15 s)
  const noShowAllowed = Date.now() >= new Date(booking.start).getTime() + NO_SHOW_GRACE_MINUTES * 60_000;

  const run = async (status: ReservationStatus, why?: string) => {
    setPending(status);
    try {
      const b = await mutation.mutateAsync({ booking, status, reason: why });
      toast.show(t(`done.${status}`, { name: booking.guest.name }));
      onDone?.(b);
      setDialog(null);
      setReason('');
    } catch (e) {
      toast.show(e instanceof Error ? e.message : t('failed'), 'error');
    } finally {
      setPending(null);
    }
  };

  const close = () => {
    setDialog(null);
    setReasonError(null);
  };

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {actions.map((s) => {
          const Icon = ICONS[s as keyof typeof ICONS];
          const disabled = s === 'NO_SHOW' && !noShowAllowed;
          const primary = PRIMARY.includes(s);
          const label = t(s);
          return (
            <Button
              key={s}
              size={compact ? 'sm' : 'md'}
              variant={primary ? 'primary' : s === 'CANCELLED' || s === 'REJECTED' ? 'ghost' : 'secondary'}
              className={compact ? 'min-h-11' : undefined}
              disabled={disabled || !!pending}
              loading={pending === s}
              title={disabled ? t('noShowTooEarly', { minutes: NO_SHOW_GRACE_MINUTES }) : compact ? label : undefined}
              onClick={(e) => {
                e.stopPropagation();
                if (s === 'CANCELLED' || s === 'REJECTED') setDialog(s);
                else run(s);
              }}
              aria-label={compact ? `${label} – ${booking.guest.name}` : undefined}
            >
              {Icon && <Icon size={16} aria-hidden="true" />}
              <span className={compact && !primary ? 'sr-only xl:not-sr-only' : undefined}>{label}</span>
            </Button>
          );
        })}
      </div>
      <Dialog
        open={dialog !== null}
        onClose={close}
        title={dialog === 'REJECTED' ? t('rejectTitle') : t('cancelTitle')}
        description={
          dialog === 'REJECTED'
            ? t('rejectBody', { name: booking.guest.name })
            : t('cancelBody', { name: booking.guest.name, party: booking.partySize, time: booking.localTime })
        }
        footer={
          <>
            <Button variant="ghost" onClick={close}>
              {dialog === 'REJECTED' ? t('keepPending') : t('keep')}
            </Button>
            <Button
              variant="danger"
              loading={pending === dialog}
              onClick={() => {
                if (dialog === 'REJECTED') {
                  if (!reason.trim()) return setReasonError(t('reasonRequired'));
                  return run('REJECTED', reason.trim());
                }
                run('CANCELLED', reason.trim() || undefined);
              }}
            >
              {dialog === 'REJECTED' ? t('confirmReject') : t('confirmCancel')}
            </Button>
          </>
        }
      >
        <Textarea
          label={t('reason')}
          optional={dialog === 'REJECTED' ? undefined : t('optional')}
          required={dialog === 'REJECTED'}
          value={reason}
          error={reasonError ?? undefined}
          onChange={(e) => {
            setReason(e.target.value);
            setReasonError(null);
          }}
          maxLength={300}
          hint={dialog === 'REJECTED' ? t('rejectHint') : undefined}
        />
        {booking.deposit?.status === 'SUCCEEDED' && <p className="mt-3 text-sm text-ink-muted">{t('refundNote')}</p>}
      </Dialog>
    </>
  );
}
