import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService, type Tx } from '../db/prisma.service';
import { AllocationService } from '../core/allocation.service';
import { AuditService, SYSTEM_ACTOR } from '../core/audit.service';
import { OutboxService } from '../core/outbox.service';
import { ReservationStateService } from '../core/reservation-state.service';
import { PaymentsService } from '../payments/payments.service';

export interface ExpiredHold {
  id: string;
  restaurantId: string;
  version: number;
  old_status: string;
}

/** Due for expiry: holds / unpaid bookings past holdExpiresAt, approval requests past approvalExpiresAt. */
const due = (now: Date): Prisma.ReservationWhereInput => ({
  OR: [
    { status: { in: ['HELD', 'PENDING_PAYMENT'] }, holdExpiresAt: { lt: now } },
    { status: 'PENDING_APPROVAL', approvalExpiresAt: { lt: now } },
  ],
});

/**
 * Expires HELD / PENDING_PAYMENT reservations whose hold ran out and PENDING_APPROVAL requests
 * nobody acted on. Every expiry goes through ReservationStateService.transition (status, version,
 * allocations released, audit + outbox) in its own tenant transaction, together with: open
 * payments and simulated checkout sessions expired, a paid amount refunded (approval requests),
 * and a lapsed waitlist offer marked EXPIRED.
 *
 * Batch-safe: candidates are read without locks, then each row is claimed with
 * `FOR UPDATE SKIP LOCKED` and the due-condition re-checked, so concurrent runs never expire the
 * same reservation twice and a row being confirmed right now is simply skipped.
 */
@Injectable()
export class HoldExpiryService {
  private readonly log = new Logger('HoldExpiry');
  private readonly state: ReservationStateService;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional() @Inject(ReservationStateService) state?: ReservationStateService,
    @Optional() @Inject(PaymentsService) private readonly payments?: PaymentsService,
  ) {
    // Standalone use (scripts/tests) gets a plain state machine; the worker injects the shared one.
    this.state = state ?? new ReservationStateService(new AllocationService(), new AuditService(), new OutboxService());
  }

  async run(now = new Date(), limit = 1000): Promise<ExpiredHold[]> {
    const candidates = await this.prisma.system.reservation.findMany({
      where: due(now),
      select: { id: true, restaurantId: true },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
    const out: ExpiredHold[] = [];
    for (const c of candidates) {
      try {
        const r = await this.prisma.tenantTx(c.restaurantId, (tx) => this.expireOne(tx, c.id, now));
        if (r) out.push(r);
      } catch (e) {
        this.log.error(`expiring ${c.id} failed: ${String((e as Error)?.message ?? e)}`);
      }
    }
    return out;
  }

  private async expireOne(tx: Tx, id: string, now: Date): Promise<ExpiredHold | null> {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Reservation"
       WHERE id = ${id}
         AND ((status IN ('HELD', 'PENDING_PAYMENT') AND "holdExpiresAt" < ${now}::timestamptz)
           OR (status = 'PENDING_APPROVAL' AND "approvalExpiresAt" < ${now}::timestamptz))
       FOR UPDATE SKIP LOCKED`;
    if (locked.length === 0) return null;
    const res = await tx.reservation.findUniqueOrThrow({ where: { id } });
    const from = res.status;
    const reason = from === 'PENDING_APPROVAL' ? 'approval expired' : 'hold expired';
    const after = await this.state.transition(tx, res, 'EXPIRED', SYSTEM_ACTOR, { reason, now });

    const open = await tx.payment.findMany({ where: { reservationId: id, status: 'REQUIRES_PAYMENT' }, select: { id: true, sessionId: true } });
    if (open.length) {
      await tx.payment.updateMany({ where: { id: { in: open.map((p) => p.id) } }, data: { status: 'EXPIRED' } });
      await tx.simCheckoutSession.updateMany({ where: { id: { in: open.map((p) => p.sessionId) }, status: 'OPEN' }, data: { status: 'EXPIRED' } });
    }
    if (from === 'PENDING_APPROVAL' && this.payments) await this.payments.refundIfPaid(tx, id, 'approval request expired');
    await tx.waitlistEntry.updateMany({ where: { offerReservationId: id, status: 'OFFERED' }, data: { status: 'EXPIRED' } });
    return { id, restaurantId: res.restaurantId, version: after.version, old_status: from };
  }
}
