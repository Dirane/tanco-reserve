import type { Restaurant } from '@prisma/client';
import { env } from '../config/env';
import { Errors } from './errors';

/**
 * Embed origin policy (spec §10, US-01). Requests from the Tanco booking pages themselves are always
 * allowed. Any other browser Origin must be in the tenant's allowedOrigins, else 403 ORIGIN_NOT_ALLOWED.
 * Server-to-server calls (no Origin header) are allowed; they are not a browser embed.
 */
export function firstPartyOrigins(): string[] {
  const e = env();
  return [e.WEB_ORIGIN, e.PUBLIC_BOOKING_URL].map((u) => {
    try {
      return new URL(u).origin;
    } catch {
      return u;
    }
  });
}

export function isOriginAllowed(r: Pick<Restaurant, 'allowedOrigins'>, origin: string | undefined | null): boolean {
  if (!origin || origin === 'null') return !origin; // literal "null" (sandboxed/file) origins are refused
  if (firstPartyOrigins().includes(origin)) return true;
  return r.allowedOrigins.includes(origin);
}

export function assertOriginAllowed(r: Pick<Restaurant, 'allowedOrigins'>, origin: string | undefined | null) {
  if (!isOriginAllowed(r, origin)) throw Errors.originNotAllowed();
}
