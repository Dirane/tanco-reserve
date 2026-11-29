import { z } from 'zod';
import { RESOURCE_TYPES } from '@tanco/shared';

/** Admin query strings for the universal endpoints (bodies use the shared schemas). */
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
const flag = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((v) => v === 'true' || v === '1');

export const servicesQuerySchema = z.object({ includeInactive: flag });
export const resourcesQuerySchema = z.object({ type: z.enum(RESOURCE_TYPES).optional(), includeInactive: flag });
export const rangeQuerySchema = z.object({ from: isoDate.optional(), to: isoDate.optional() });
export const sessionsAdminQuerySchema = rangeQuerySchema.extend({ serviceId: z.string().min(1).max(64).optional() });
