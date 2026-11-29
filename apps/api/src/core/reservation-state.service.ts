import { Injectable } from '@nestjs/common';
import { Prisma, Reservation, ReservationStatus } from '@prisma/client';
import { ACTIVE_STATUSES, canTransition, type EventType } from '@tanco/shared';
import type { Tx } from '../db/prisma.service';
import { Errors } from '../common/errors';
import { AllocationService } from './allocation.service';
import { AuditService, type Actor } from './audit.service';
import { OutboxService } from './outbox.service';

/** Domain event emitted for a status change (EXPIRED etc. stay on the generic status_changed event). */
export function eventFor(from: ReservationStatus, to: ReservationStatus): EventType {
  if (to === 'CONFIRMED') return from === 'PENDING_APPROVAL' ? 'reservation.approved.v1' : 'reservation.confirmed.v1';
  const map: Partial<Record<ReservationStatus, EventType>> = {
    CANCELLED: 'reservation.cancelled.v1',
    PENDING_PAYMENT: 'reservation.pending_payment.v1',
    PENDING_APPROVAL: 'reservation.pending_approval.v1',
    REJECTED: 'reservation.rejected.v1',
  };
  return map[to] ?? 'reservation.status_changed.v1';
}

/**
 * The only place a reservation's status changes. It rejects illegal moves, bumps version
 * (optimistic concurrency), releases tables, and writes AuditLog + OutboxEvent in the same tx.
 */
@Injectable()
export class ReservationStateService {
  constructor(
    private readonly allocations: AllocationService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async transition(
    tx: Tx,
    reservation: Reservation,
    to: ReservationStatus,
    actor: Actor,
    opts: { reason?: string; event?: EventType | null; extra?: Prisma.ReservationUncheckedUpdateManyInput; now?: Date } = {},
  ): Promise<Reservation> {
    const from = reservation.status;
    if (!canTransition(from, to)) throw Errors.invalidTransition(from, to);
    const now = opts.now ?? new Date();

    const timestamps: Prisma.ReservationUncheckedUpdateManyInput = {};
    if (to === 'SEATED') timestamps.seatedAt = now;
    if (to === 'CHECKED_IN') timestamps.checkedInAt = now;
    if (from === 'PENDING_APPROVAL' && to === 'CONFIRMED') timestamps.approvedAt = now;
    if (to === 'REJECTED') timestamps.rejectReason = opts.reason ?? null;
    if (to !== 'PENDING_APPROVAL' && from === 'PENDING_APPROVAL') timestamps.approvalExpiresAt = null;
    if (to === 'COMPLETED') timestamps.completedAt = now;
    if (to === 'CANCELLED') {
      timestamps.cancelledAt = now;
      timestamps.cancelReason = opts.reason ?? null;
    }
    if (['CONFIRMED', 'CANCELLED', 'EXPIRED', 'PENDING_APPROVAL', 'REJECTED'].includes(to)) timestamps.holdToken = null;

    // Optimistic lock: the row must still be at the version we read.
    const updated = await tx.reservation.updateMany({
      where: { id: reservation.id, version: reservation.version, status: from },
      data: { status: to, version: { increment: 1 }, ...timestamps, ...(opts.extra ?? {}) },
    });
    if (updated.count !== 1) throw Errors.invalidTransition(from, to);
    const after = await tx.reservation.findUniqueOrThrow({ where: { id: reservation.id } });

    if (!ACTIVE_STATUSES.includes(to)) await this.allocations.release(tx, reservation.id);
    if (to === 'COMPLETED') await this.allocations.endNow(tx, reservation.id, now);
    if (to === 'COMPLETED' || to === 'NO_SHOW') {
      if (reservation.guestId) {
        await tx.guest.update({
          where: { id: reservation.guestId },
          data: to === 'COMPLETED' ? { visitCount: { increment: 1 } } : { noShowCount: { increment: 1 } },
        });
      }
    }

    await this.audit.record(tx, reservation.restaurantId, actor, `reservation.${to.toLowerCase()}`, 'Reservation', reservation.id, { status: from }, { status: to, reason: opts.reason });

    const event: EventType | null = opts.event !== undefined ? opts.event : eventFor(from, to);
    if (event) {
      await this.outbox.emit(tx, reservation.restaurantId, event, {
        reservationId: reservation.id,
        from,
        to,
        version: after.version,
        reason: opts.reason ?? null,
      });
    }
    return after;
  }
}
