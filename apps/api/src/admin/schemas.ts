import { z } from 'zod';
import { BOOKING_SOURCES, RESERVATION_STATUSES } from '@tanco/shared';

/** Admin-only query/patch schemas that are not (yet) in @tanco/shared. */
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
const id = z.string().min(1).max(64);

export const dateQuerySchema = z.object({ date: isoDate.optional() });

export const bookingsQuerySchema = z.object({
  date: isoDate.optional(),
  status: z.enum(RESERVATION_STATUSES).optional(),
  source: z.enum(BOOKING_SOURCES).optional(),
  /** Search mode (spec §16: search, filters, cursor pagination). Any of these switches from the one-day list. */
  from: isoDate.optional(),
  to: isoDate.optional(),
  q: z.string().trim().min(1).max(100).optional(),
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export const isSearchQuery = (q: { from?: string; to?: string; q?: string; cursor?: string; limit?: number }) =>
  q.from !== undefined || q.to !== undefined || q.q !== undefined || q.cursor !== undefined || q.limit !== undefined;

export const rangeQuerySchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  format: z.enum(['json', 'csv']).default('json'),
});

export const guestsQuerySchema = z.object({ search: z.string().trim().max(100).optional() });

export const auditQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });

export const areaPatchSchema = z
  .object({
    name: z.string().min(1).max(60),
    onlineBookable: z.boolean(),
    sortOrder: z.number().int().min(0),
  })
  .partial();

export const tablePatchSchema = z
  .object({
    areaId: id,
    name: z.string().min(1).max(30),
    minSeats: z.number().int().min(1).max(50),
    maxSeats: z.number().int().min(1).max(50),
    onlineBookable: z.boolean(),
    active: z.boolean(),
  })
  .partial();
