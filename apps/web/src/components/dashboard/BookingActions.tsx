'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Armchair, CheckCheck, UserX, XCircle } from 'lucide-react';
import { NO_SHOW_GRACE_MINUTES } from '@tanco/shared';
import type { AdminBooking, ReservationStatus } from '@/lib/types';
import { Button, Dialog, Textarea, useToast } from '@/components/ui';
import { useStatusChange } from './hooks';

const ACTIONS: Partial<Record<ReservationStatus, ReservationStatus[]>> = {
  CONFIRMED: ['SEATED', 'NO_SHOW', 'CANCELLED'],
  PENDING_PAYMENT: ['CANCELLED'],
  HELD: ['CANCELLED'],
  SEATED: ['COMPLETED'],
};

const ICONS = { SEATED: Armchair, COMPLETED: CheckCheck, NO_SHOW: UserX, CANCELLED: XCircle } as const;

export function BookingActions({ booking, compact, onDone }: { booking: AdminBooking; compact?: boolean; onDone?: (b: AdminBooking) => void }) {
  const t = useTranslations('dashboard.actions');
  const toast = useToast();
  const mutation = useStatusChange();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState<ReservationStatus | null>(null);
  const actions = ACTIONS[booking.status] ?? [];
  if (actions.length === 0) return null;

  // eslint-disable-next-line react-hooks/purity -- render-time clock check is intentional (refetched every 15 s)
  const noShowAllowed = Date.now() >= new Date(booking.start).getTime() + NO_SHOW_GRACE_MINUTES * 60_000;

  const run = async (status: ReservationStatus, why?: string) => {
    setPending(status);
    try {
      const b = await mutation.mutateAsync({ booking, status, reason: why });
      toast.show(t(`done.${status as 'SEATED'}`, { name: booking.guest.name }));
      onDone?.(b);
      setConfirmCancel(false);
      setReason('');
    } catch (e) {
      toast.show(e instanceof Error ? e.message : t('failed'), 'error');
    } finally {
      setPending(null);
    }
  };

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {actions.map((s) => {
          const Icon = ICONS[s as keyof typeof ICONS];
          const disabled = s === 'NO_SHOW' && !noShowAllowed;
          const primary = s === 'SEATED' || s === 'COMPLETED';
          return (
            <Button
              key={s}
              size={compact ? 'sm' : 'md'}
              variant={primary ? 'primary' : s === 'CANCELLED' ? 'ghost' : 'secondary'}
              className={compact ? 'min-h-10' : undefined}
              disabled={disabled || !!pending}
              loading={pending === s}
              title={disabled ? t('noShowTooEarly', { minutes: NO_SHOW_GRACE_MINUTES }) : compact ? t(s as 'SEATED') : undefined}
              onClick={(e) => {
                e.stopPropagation();
                if (s === 'CANCELLED') setConfirmCancel(true);
                else run(s);
              }}
              aria-label={compact ? `${t(s as 'SEATED')} – ${booking.guest.name}` : undefined}
            >
              {Icon && <Icon size={16} aria-hidden="true" />}
              <span className={compact && !primary ? 'sr-only xl:not-sr-only' : undefined}>{t(s as 'SEATED')}</span>
            </Button>
          );
        })}
      </div>
      <Dialog
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        title={t('cancelTitle')}
        description={t('cancelBody', { name: booking.guest.name, party: booking.partySize, time: booking.localTime })}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmCancel(false)}>
              {t('keep')}
            </Button>
            <Button variant="danger" loading={pending === 'CANCELLED'} onClick={() => run('CANCELLED', reason.trim() || undefined)}>
              {t('confirmCancel')}
            </Button>
          </>
        }
      >
        <Textarea label={t('reason')} optional={t('optional')} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
        {booking.deposit?.status === 'SUCCEEDED' && <p className="mt-3 text-sm text-ink-muted">{t('refundNote')}</p>}
      </Dialog>
    </>
  );
}
