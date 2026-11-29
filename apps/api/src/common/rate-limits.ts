/**
 * Public rate limits (spec §5: rate-limit slot searches, holds and cancellations).
 * Defaults are the production values; RATE_LIMIT_HOLDS / RATE_LIMIT_SEARCH (per IP) can raise them for
 * load or e2e environments. The unit/integration suite (NODE_ENV=test) runs effectively unthrottled.
 * Read at module load because @Throttle() is evaluated when the controller class is defined.
 */
const isTest = process.env.NODE_ENV === 'test';
const num = (v: string | undefined, d: number) => (v && /^\d+$/.test(v) ? Number(v) : d);

/** Holds, bookings, reschedules, waitlist joins: per IP per 10 minutes. */
export const HOLD_LIMIT = { default: { limit: isTest ? 100_000 : num(process.env.RATE_LIMIT_HOLDS, 10), ttl: 10 * 60_000 } };
/** Availability searches: per IP per minute. */
export const AVAILABILITY_LIMIT = { default: { limit: isTest ? 100_000 : num(process.env.RATE_LIMIT_SEARCH, 60), ttl: 60_000 } };
/** "Find my booking" link requests: per IP per 10 minutes (each email is also capped per booking per hour). */
export const LOOKUP_LIMIT = { default: { limit: isTest ? 100_000 : num(process.env.RATE_LIMIT_LOOKUP, 5), ttl: 10 * 60_000 } };
