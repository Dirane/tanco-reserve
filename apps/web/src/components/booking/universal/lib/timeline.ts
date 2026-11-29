import type { ReservationStatus } from '@tanco/shared';

export type TimelineKey = 'requested' | 'payment' | 'approval' | 'confirmed' | 'checkedIn' | 'completed' | 'cancelled' | 'rejected' | 'expired' | 'noShow';
export type TimelineState = 'done' | 'current' | 'todo' | 'failed';

const NEGATIVE: Partial<Record<ReservationStatus, TimelineKey>> = { CANCELLED: 'cancelled', REJECTED: 'rejected', EXPIRED: 'expired', NO_SHOW: 'noShow' };

/** Status timeline steps for a booking (pure; unit-tested). */
export function timelineSteps(status: ReservationStatus, opts: { payment: boolean; approval: boolean }): { key: TimelineKey; state: TimelineState }[] {
  const order: TimelineKey[] = ['requested'];
  if (opts.payment) order.push('payment');
  if (opts.approval || status === 'PENDING_APPROVAL' || status === 'REJECTED') order.push('approval');
  order.push('confirmed');
  if (status === 'CHECKED_IN' || status === 'SEATED' || status === 'COMPLETED') order.push('checkedIn');
  if (status === 'COMPLETED') order.push('completed');

  const reached: Partial<Record<ReservationStatus, TimelineKey>> = {
    HELD: 'requested',
    PENDING_PAYMENT: 'payment',
    PENDING_APPROVAL: 'approval',
    CONFIRMED: 'confirmed',
    CHECKED_IN: 'checkedIn',
    SEATED: 'checkedIn',
    COMPLETED: 'completed',
  };
  const negative = NEGATIVE[status];
  if (negative) {
    // Rejection happens at the approval step; other endings follow the last completed step.
    const stopAt = status === 'REJECTED' ? order.indexOf('approval') : status === 'NO_SHOW' ? order.indexOf('confirmed') + 1 : 1;
    const kept = order.slice(0, Math.max(1, stopAt)).map((key) => ({ key, state: 'done' as const }));
    return [...kept, { key: negative, state: 'failed' }];
  }
  const current = reached[status] ?? 'requested';
  const idx = order.indexOf(current);
  return order.map((key, i) => ({
    key,
    state: i < idx ? 'done' : i === idx ? (current === 'confirmed' || current === 'completed' || current === 'checkedIn' ? 'done' : 'current') : 'todo',
  }));
}
