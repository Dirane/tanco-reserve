import type { ZodType } from 'zod';
import { Errors } from './errors';

/** Validate untrusted input against a shared zod schema; throws VALIDATION_ERROR (400). */
export function parse<T>(schema: ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) {
    throw Errors.validation(r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return r.data;
}
