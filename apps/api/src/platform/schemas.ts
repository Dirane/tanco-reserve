import { z } from 'zod';

/** Platform-only query schemas (admin pagination); request bodies use @tanco/shared schemas. */
export const deliveriesQuerySchema = z.object({
  cursor: z.string().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  status: z.enum(['PENDING', 'SUCCEEDED', 'FAILED', 'DEAD']).optional(),
});
