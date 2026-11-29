import { Injectable } from '@nestjs/common';
import type { Tx } from '../db/prisma.service';
import { isExclusionViolation } from '../db/pg-errors';
import { Errors } from '../common/errors';

/**
 * Table and resource allocations. Prisma has no range type, so these use raw SQL.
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

  /** Release every allocation (tables and resources) held by a reservation. */
  async release(tx: Tx, reservationId: string) {
    await tx.$executeRaw`UPDATE "TableAllocation" SET active = false WHERE "reservationId" = ${reservationId} AND active`;
    await tx.$executeRaw`UPDATE "ResourceAllocation" SET active = false WHERE "reservationId" = ${reservationId} AND active`;
  }

  /* ---------- resources (universal models; constraint no_resource_double_booking) ---------- */

  /** Occupy resources for a reservation or a session over [start, end) (buffers already applied). */
  async allocateResources(
    tx: Tx,
    restaurantId: string,
    owner: { reservationId: string } | { sessionId: string },
    resourceIds: string[],
    start: Date,
    end: Date,
  ) {
    const reservationId = 'reservationId' in owner ? owner.reservationId : null;
    const sessionId = 'sessionId' in owner ? owner.sessionId : null;
    for (const resourceId of resourceIds) {
      await tx.$executeRaw`
        INSERT INTO "ResourceAllocation" ("id","restaurantId","reservationId","sessionId","resourceId","period","active")
        VALUES (gen_random_uuid()::text, ${restaurantId}, ${reservationId}, ${sessionId}, ${resourceId},
                tstzrange(${start}::timestamptz, ${end}::timestamptz, '[)'), true)`;
    }
  }

  async releaseSession(tx: Tx, sessionId: string) {
    await tx.$executeRaw`UPDATE "ResourceAllocation" SET active = false WHERE "sessionId" = ${sessionId} AND active`;
  }

  /** Active resource allocations overlapping [from, to) for the current tenant (RLS scoped). */
  async resourceBusy(tx: Tx, from: Date, to: Date, opts: { excludeReservationId?: string; excludeSessionId?: string; resourceIds?: string[] } = {}) {
    const rows = await tx.$queryRaw<{ resourceId: string; start: Date; end: Date; reservationId: string | null; sessionId: string | null }[]>`
      SELECT "resourceId", lower(period) AS "start", upper(period) AS "end", "reservationId", "sessionId"
        FROM "ResourceAllocation"
       WHERE active AND period && tstzrange(${from}::timestamptz, ${to}::timestamptz, '[)')`;
    return rows.filter(
      (r) =>
        (!opts.excludeReservationId || r.reservationId !== opts.excludeReservationId) &&
        (!opts.excludeSessionId || r.sessionId !== opts.excludeSessionId) &&
        (!opts.resourceIds || opts.resourceIds.includes(r.resourceId)),
    );
  }

  /** Resource allocations of one reservation (for display and moves). */
  async resourcesOf(tx: Tx, reservationId: string) {
    return tx.$queryRaw<{ resourceId: string; start: Date; end: Date; active: boolean }[]>`
      SELECT "resourceId", lower(period) AS "start", upper(period) AS "end", active
        FROM "ResourceAllocation" WHERE "reservationId" = ${reservationId} ORDER BY "createdAt"`;
  }

  /** Shorten the active allocation so the table frees up now (guests left early). */
  async endNow(tx: Tx, reservationId: string, at: Date) {
    await tx.$executeRaw`
      UPDATE "TableAllocation"
         SET period = tstzrange(lower(period), GREATEST(lower(period) + interval '1 minute', ${at}::timestamptz), '[)')
       WHERE "reservationId" = ${reservationId} AND active`;
    await tx.$executeRaw`
      UPDATE "ResourceAllocation"
         SET period = tstzrange(lower(period), GREATEST(lower(period) + interval '1 minute', LEAST(upper(period), ${at}::timestamptz)), '[)')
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
