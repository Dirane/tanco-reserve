import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Resource, Service } from '@prisma/client';
import { isExclusionViolation, pgCode } from '../db/pg-errors';
import { Errors } from '../common/errors';
import { AvailabilityCache } from '../public/availability-cache';
import type { LoadedService } from './universal-context.service';

export const MAX_TX_ATTEMPTS = 3;

/** Service availability responses (separate instance and key space from the restaurant table cache). */
@Injectable()
export class ServiceAvailabilityCache extends AvailabilityCache {}

/**
 * Run a whole booking transaction, retrying (fresh reads included) when the resource exclusion
 * constraint rejects an allocation because a concurrent request took the resource first.
 * After the last attempt `onExhausted` builds the 409 answer.
 */
export async function withExclusionRetry<T>(fn: () => Promise<T>, onExhausted: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      // 23P01: someone took the resource first. 40P01/40001: the database aborted us to break a lock cycle.
      if (!isExclusionViolation(e) && !isRetryableConflict(e)) throw e;
      if (attempt >= MAX_TX_ATTEMPTS) return onExhausted();
    }
  }
}

export const isRetryableConflict = (e: unknown) => ['40P01', '40001'].includes(pgCode(e) ?? '') || /deadlock detected/i.test(String((e as Error)?.message));

/** Foreign-key violation (P2003 / 23503): a referenced id does not exist in this tenant. */
export const isForeignKeyViolation = (e: unknown) =>
  (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003') || pgCode(e) === '23503';

export const isCheckViolation = (e: unknown) => pgCode(e) === '23514' || /violates check constraint/i.test(String((e as Error)?.message));

/** Map database constraint errors of admin writes to the error envelope (404 / 422), rethrow the rest. */
export function rethrowDb(e: unknown, what: string): never {
  if (isForeignKeyViolation(e)) throw Errors.notFound(what);
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw Errors.policy(`A ${what.toLowerCase()} with this name already exists`);
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') throw Errors.notFound(what);
  if (isCheckViolation(e)) throw Errors.policy(`These ${what.toLowerCase()} settings are not consistent`);
  throw e;
}

export const waitlistReference = (id: string) => `WL-${id.slice(-6).toUpperCase()}`;

/** STAFF resources linked to a service (active), ordered for display. */
export function staffOf(service: LoadedService): Pick<Resource, 'id' | 'name'>[] {
  const seen = new Map<string, Resource>();
  for (const l of service.links) if (l.resource.active && l.resource.type === 'STAFF') seen.set(l.resource.id, l.resource);
  return [...seen.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)).map((r) => ({ id: r.id, name: r.name }));
}

/** Catalog entry (public, snake_case, design §6). */
export function toPublicService(s: LoadedService) {
  return {
    id: s.id,
    name: s.name,
    description: s.description,
    category: s.category,
    model: s.model,
    duration_minutes: s.durationMinutes,
    max_duration_minutes: s.maxDurationMinutes,
    price: { amount_minor: s.priceMinor, currency: s.currency, unit: s.priceUnit },
    tax_rate_bps: s.taxRateBps,
    payment_mode: s.paymentMode,
    deposit_minor: s.depositMinor,
    deposit_percent: s.depositPercent,
    requires_approval: s.requiresApproval,
    max_quantity: s.maxQuantity,
    min_nights: s.minNights,
    max_nights: s.maxNights,
    check_in_time: s.checkInTime,
    check_out_time: s.checkOutTime,
    fulfillment: s.fulfillment,
    cancel_cutoff_minutes: s.cancelCutoffMinutes,
    max_days_ahead: s.maxDaysAhead,
    intake_fields: s.intakeFields,
    staff: staffOf(s),
  };
}

export const serviceRef = (s: Pick<Service, 'id' | 'name' | 'model'>) => ({ id: s.id, name: s.name, model: s.model });
