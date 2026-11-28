import { Injectable } from '@nestjs/common';
import { Reservation, ReservationStatus } from '@prisma/client';
import { ACTIVE_STATUSES, canTransition, type EventType } from '@tanco/shared';
import type { Tx } from '../db/prisma.service';
import { Errors } from '../common/errors';
import { AllocationService } from './allocation.service';
import { AuditService, type Actor } from './audit.service';
import { OutboxService } from './outbox.service';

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
    opts: { reason?: string; event?: EventType | null; extra?: Partial<Reservation>; now?: Date } = {},
  ): Promise<Reservation> {
    const from = reservation.status;
    if (!canTransition(from, to)) throw Errors.invalidTransition(from, to);
    const now = opts.now ?? new Date();

    const timestamps: Partial<Reservation> = {};
    if (to === 'SEATED') timestamps.seatedAt = now;
    if (to === 'COMPLETED') timestamps.completedAt = now;
    if (to === 'CANCELLED') {
      timestamps.cancelledAt = now;
      timestamps.cancelReason = opts.reason ?? null;
    }
    if (to === 'CONFIRMED' || to === 'CANCELLED' || to === 'EXPIRED') timestamps.holdToken = null;

    // Optimistic lock: the row must still be at the version we read.
    const updated = await tx.reservation.updateMany({
      where: { id: reservation.id, version: reservation.version, status: from },
      data: { status: to, version: { increment: 1 }, ...timestamps, ...(opts.extra ?? {}) },
    });
    if (updated.count !== 1) throw Errors.invalidTransition(from, to);
    const after = await tx.reservation.findUniqueOrThrow({ where: { id: reservation.id } });

    if (!ACTIVE_STATUSES.includes(to)) await this.allocations.release(tx, reservation.id);
    if (to === 'COMPLETED') await this.allocations.endNow(tx, reservation.id, now);
    if (to === 'SEATED' || to === 'COMPLETED' || to === 'NO_SHOW') {
      if (reservation.guestId && to !== 'SEATED') {
        await tx.guest.update({
          where: { id: reservation.guestId },
          data: to === 'COMPLETED' ? { visitCount: { increment: 1 } } : { noShowCount: { increment: 1 } },
        });
      }
    }

    await this.audit.record(tx, reservation.restaurantId, actor, `reservation.${to.toLowerCase()}`, 'Reservation', reservation.id, { status: from }, { status: to, reason: opts.reason });

    const event: EventType | null =
      opts.event !== undefined
        ? opts.event
        : to === 'CONFIRMED'
          ? 'reservation.confirmed.v1'
          : to === 'CANCELLED'
            ? 'reservation.cancelled.v1'
            : to === 'PENDING_PAYMENT'
              ? 'reservation.pending_payment.v1'
              : 'reservation.status_changed.v1';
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
