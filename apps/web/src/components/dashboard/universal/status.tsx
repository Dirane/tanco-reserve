'use client';
import type { ReservationStatus } from '@tanco/shared';
import { Badge, type Tone } from '@/components/ui';
import { useDT } from './i18n';

/** Tones for every status incl. Phase 2 ones (ui/Badge's STATUS_TONE predates them). Text label always shown, never colour only. */
export const STATUS_TONES: Record<ReservationStatus, Tone> = {
  HELD: 'neutral',
  PENDING_PAYMENT: 'warning',
  PENDING_APPROVAL: 'accent',
  CONFIRMED: 'info',
  SEATED: 'success',
  CHECKED_IN: 'success',
  COMPLETED: 'neutral',
  CANCELLED: 'danger',
  NO_SHOW: 'danger',
  EXPIRED: 'neutral',
  REJECTED: 'danger',
};

export const STATUS_BARS: Record<ReservationStatus, string> = {
  HELD: 'bg-surface-muted text-ink-muted border-line-strong border-dashed',
  PENDING_PAYMENT: 'bg-warning-soft text-warning border-warning/40 border-dashed',
  PENDING_APPROVAL: 'bg-accent-soft text-accent border-accent/50 border-dashed',
  CONFIRMED: 'bg-info-soft text-info border-info/40',
  SEATED: 'bg-success-soft text-success border-success/40',
  CHECKED_IN: 'bg-success-soft text-success border-success/40',
  COMPLETED: 'bg-surface-muted text-ink-muted border-line-strong',
  CANCELLED: 'bg-danger-soft text-danger border-danger/40 line-through',
  NO_SHOW: 'bg-danger-soft text-danger border-danger/40',
  EXPIRED: 'bg-surface-muted text-ink-subtle border-line',
  REJECTED: 'bg-danger-soft text-danger border-danger/40 line-through',
};

export const INACTIVE_STATUSES: ReservationStatus[] = ['CANCELLED', 'NO_SHOW', 'EXPIRED', 'REJECTED'];

export function useStatusLabel() {
  const t = useDT('status');
  return (s: string) => (t.has(s) ? t(s) : s);
}

export function StatusBadge({ status, className }: { status: ReservationStatus; className?: string }) {
  const label = useStatusLabel();
  return (
    <Badge tone={STATUS_TONES[status] ?? 'neutral'} dot className={className}>
      {label(status)}
    </Badge>
  );
}
