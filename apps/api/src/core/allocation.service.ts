import { Injectable } from '@nestjs/common';
import type { Tx } from '../db/prisma.service';
import { isExclusionViolation } from '../db/pg-errors';
import { Errors } from '../common/errors';

/**
 * Table allocations. Prisma has no range type, so these use raw SQL.
 * The database constraint no_double_booking guarantees no overlap for active rows.
 */
@Injectable()
export class AllocationService {
  async allocate(tx: Tx, restaurantId: string, reservationId: string, tableId: string, start: Date, end: Date) {
    await tx.$executeRaw`
      INSERT INTO "TableAllocation" ("id","restaurantId","reservationId","tableId","period","active")
      VALUES (gen_random_uuid()::text, ${restaurantId}, ${reservationId}, ${tableId},
              tstzrange(${start}::timestamptz, ${end}::timestamptz, '[)'), true)`;
  }

  async release(tx: Tx, reservationId: string) {
    await tx.$executeRaw`UPDATE "TableAllocation" SET active = false WHERE "reservationId" = ${reservationId} AND active`;
  }

  /** Shorten the active allocation so the table frees up now (guests left early). */
  async endNow(tx: Tx, reservationId: string, at: Date) {
    await tx.$executeRaw`
      UPDATE "TableAllocation"
         SET period = tstzrange(lower(period), GREATEST(lower(period) + interval '1 minute', ${at}::timestamptz), '[)')
       WHERE "reservationId" = ${reservationId} AND active`;
  }

  /** Active allocations overlapping [from, to) for the current tenant (RLS scoped). */
  async busy(tx: Tx, from: Date, to: Date, excludeReservationId?: string) {
    const rows = await tx.$queryRaw<{ tableId: string; start: Date; end: Date; reservationId: string }[]>`
      SELECT "tableId", lower(period) AS "start", upper(period) AS "end", "reservationId"
        FROM "TableAllocation"
       WHERE active AND period && tstzrange(${from}::timestamptz, ${to}::timestamptz, '[)')`;
    return excludeReservationId ? rows.filter((r) => r.reservationId !== excludeReservationId) : rows;
  }

  /** Translate the exclusion violation into the public 409 error. */
  static rethrow(e: unknown): never {
    if (isExclusionViolation(e)) throw Errors.slotUnavailable();
    throw e;
  }
}
