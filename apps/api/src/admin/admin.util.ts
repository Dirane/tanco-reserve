import { Prisma } from '@prisma/client';
import { DateTime, IANAZone } from 'luxon';
import { Errors } from '../common/errors';
import { isExclusionViolation } from '../db/pg-errors';
import { AllocationService } from '../core/allocation.service';

/** TR- + last 6 chars of the id, uppercased (contract). */
export const reference = (id: string) => `TR-${id.slice(-6).toUpperCase()}`;

/** [start, end) of a local calendar day as UTC instants. */
export function dayBounds(date: string, zone: string) {
  const d = DateTime.fromISO(date, { zone });
  if (!d.isValid) throw Errors.validation([{ path: 'date', message: 'Invalid date' }]);
  return { from: d.startOf('day').toJSDate(), to: d.plus({ days: 1 }).startOf('day').toJSDate() };
}

export const todayIn = (zone: string) => DateTime.now().setZone(zone).toISODate()!;

export function assertZone(zone: string) {
  if (!IANAZone.isValidZone(zone)) throw Errors.validation([{ path: 'timeZone', message: 'Unknown IANA time zone' }]);
}

export const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

/** Unique constraint -> 422 with a readable message; anything else is rethrown. */
export function rethrowUnique(e: unknown, message: string): never {
  if (isUniqueViolation(e)) throw Errors.policy(message);
  throw e;
}

/**
 * Run a whole allocation transaction, retrying up to 3 times when the database exclusion
 * constraint fires (a concurrent request took the table). Final failure -> 409 SLOT_UNAVAILABLE.
 */
export async function withAllocationRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (isExclusionViolation(e) && i < attempts) continue;
      AllocationService.rethrow(e);
    }
  }
}

/** from <= to and at most 366 days. */
export function assertDateRange(from: string, to: string) {
  const a = DateTime.fromISO(from);
  const b = DateTime.fromISO(to);
  if (!a.isValid || !b.isValid || b < a) throw Errors.validation([{ path: 'from', message: '`from` must be on or before `to`' }]);
  if (b.diff(a, 'days').days > 366) throw Errors.validation([{ path: 'to', message: 'Range is limited to 366 days' }]);
}
