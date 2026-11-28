import { Injectable, Inject } from '@nestjs/common';
import { PrismaService } from '../db/prisma.service';

export interface ExpiredHold {
  id: string;
  restaurantId: string;
  version: number;
  old_status: string;
}

/**
 * Expires HELD / PENDING_PAYMENT reservations whose hold ran out, in ONE SQL statement
 * (one transaction): status -> EXPIRED (version + 1, hold token cleared), allocations deactivated,
 * open payments and simulated checkout sessions expired, plus the audit row and outbox event that
 * ReservationStateService would write. Rows are claimed with FOR UPDATE SKIP LOCKED and re-checked,
 * so concurrent runs never expire the same reservation twice; a second run finds nothing to do.
 */
@Injectable()
export class HoldExpiryService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async run(now = new Date(), limit = 1000): Promise<ExpiredHold[]> {
    const ts = now.toISOString();
    return this.prisma.system.$queryRaw<ExpiredHold[]>`
      WITH cand AS (
        SELECT id, status::text AS old_status
          FROM "Reservation"
         WHERE status IN ('HELD', 'PENDING_PAYMENT')
           AND "holdExpiresAt" IS NOT NULL
           AND "holdExpiresAt" < ${ts}::timestamptz
         ORDER BY "holdExpiresAt"
         LIMIT ${limit}
         FOR UPDATE SKIP LOCKED
      ), exp AS (
        UPDATE "Reservation" r
           SET status = 'EXPIRED', version = r.version + 1, "holdToken" = NULL,
               "updatedAt" = ${ts}::timestamptz
          FROM cand
         WHERE r.id = cand.id AND r.status IN ('HELD', 'PENDING_PAYMENT')
        RETURNING r.id, r."restaurantId", r.version, cand.old_status
      ), alloc AS (
        UPDATE "TableAllocation" a SET active = false
          FROM exp WHERE a."reservationId" = exp.id AND a.active
        RETURNING a.id
      ), pay AS (
        UPDATE "Payment" p SET status = 'EXPIRED', "updatedAt" = ${ts}::timestamptz
          FROM exp WHERE p."reservationId" = exp.id AND p.status = 'REQUIRES_PAYMENT'
        RETURNING p."sessionId"
      ), sim AS (
        UPDATE "SimCheckoutSession" s SET status = 'EXPIRED'
          FROM pay WHERE s.id = pay."sessionId" AND s.status = 'OPEN'
        RETURNING s.id
      ), aud AS (
        INSERT INTO "AuditLog" (id, "restaurantId", "actorType", action, entity, "entityId", before, after, at)
        SELECT gen_random_uuid()::text, exp."restaurantId", 'SYSTEM', 'reservation.expired', 'Reservation', exp.id,
               jsonb_build_object('status', exp.old_status),
               jsonb_build_object('status', 'EXPIRED', 'reason', 'hold expired'),
               ${ts}::timestamptz
          FROM exp
        RETURNING 1
      ), obx AS (
        INSERT INTO "OutboxEvent" (id, "restaurantId", type, payload, "createdAt")
        SELECT gen_random_uuid()::text, exp."restaurantId", 'reservation.status_changed.v1',
               jsonb_build_object('reservationId', exp.id, 'from', exp.old_status, 'to', 'EXPIRED',
                                  'version', exp.version, 'reason', 'hold expired'),
               ${ts}::timestamptz
          FROM exp
        RETURNING 1
      )
      SELECT id, "restaurantId", version, old_status FROM exp`;
  }
}
