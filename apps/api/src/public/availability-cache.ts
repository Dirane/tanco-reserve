import { Injectable } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { env } from '../config/env';
import { safeEqual } from '../common/crypto';

export const AVAILABILITY_CACHE_TTL_MS = 30_000;

/**
 * 30-second in-memory cache of public availability responses, keyed by
 * restaurant / local date / party size / area. Any booking change for a restaurant and date
 * drops every entry for that pair. It only speeds up browsing: holds always re-check in the DB.
 * (Single-process cache; with several API instances each has its own, bounded by the TTL.)
 */
@Injectable()
export class AvailabilityCache {
  private readonly entries = new Map<string, { at: number; value: unknown }>();

  private static key(restaurantId: string, date: string, partySize: number, areaId?: string) {
    return `${restaurantId}|${date}|${partySize}|${areaId ?? ''}`;
  }

  get<T>(restaurantId: string, date: string, partySize: number, areaId?: string): T | undefined {
    const k = AvailabilityCache.key(restaurantId, date, partySize, areaId);
    const e = this.entries.get(k);
    if (!e) return undefined;
    if (Date.now() - e.at > AVAILABILITY_CACHE_TTL_MS) {
      this.entries.delete(k);
      return undefined;
    }
    return e.value as T;
  }

  set(restaurantId: string, date: string, partySize: number, areaId: string | undefined, value: unknown) {
    if (this.entries.size > 5_000) this.prune();
    this.entries.set(AvailabilityCache.key(restaurantId, date, partySize, areaId), { at: Date.now(), value });
  }

  /** Drop cached availability for a restaurant (one local date, or all dates). */
  invalidate(restaurantId: string, date?: string) {
    const prefix = date ? `${restaurantId}|${date}|` : `${restaurantId}|`;
    for (const k of this.entries.keys()) if (k.startsWith(prefix)) this.entries.delete(k);
  }

  private prune() {
    const now = Date.now();
    for (const [k, e] of this.entries) if (now - e.at > AVAILABILITY_CACHE_TTL_MS) this.entries.delete(k);
    if (this.entries.size > 5_000) this.entries.clear();
  }
}

const tokenSig = (restaurantId: string, payload: string) =>
  createHmac('sha256', env().JWT_SECRET).update(`avail.${restaurantId}.${payload}`).digest('base64url').slice(0, 22);

/**
 * Opaque, signed token for a slot: base64url(JSON{s,p}).hmac(restaurant, payload).
 * Carries only the start instant and party size (never a table or restaurant id).
 */
export function availabilityToken(restaurantId: string, start: string, partySize: number): string {
  const payload = Buffer.from(JSON.stringify({ s: start, p: partySize })).toString('base64url');
  return `${payload}.${tokenSig(restaurantId, payload)}`;
}

/** Verify a token for this restaurant; null if tampered or foreign. */
export function readAvailabilityToken(restaurantId: string, token: string): { start: string; partySize: number } | null {
  const [payload, sig] = token.split('.');
  if (!payload || !sig || !safeEqual(tokenSig(restaurantId, payload), sig)) return null;
  try {
    const v = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { s: string; p: number };
    return { start: v.s, partySize: v.p };
  } catch {
    return null;
  }
}
