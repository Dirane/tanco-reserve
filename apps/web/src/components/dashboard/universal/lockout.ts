'use client';
import { useEffect, useState } from 'react';

/**
 * When a locked account (423 ACCOUNT_LOCKED) may try again. Accepts `details.lockedUntil` (ISO)
 * or `details.retryAfterSeconds`; falls back to 15 minutes.
 */
export function lockedUntilFrom(details: Record<string, unknown> | undefined, now: number): number {
  const d = details ?? {};
  const until = typeof d.lockedUntil === 'string' ? Date.parse(d.lockedUntil) : NaN;
  if (Number.isFinite(until) && until > now) return until;
  const secs = Number(d.retryAfterSeconds ?? d.retry_after_seconds ?? d.retryAfter);
  if (Number.isFinite(secs) && secs > 0) return now + secs * 1000;
  return now + 15 * 60_000;
}

/** Whole seconds left until `until` (0 when passed), updated every second. */
export function useCountdown(until: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [until]);
  return until ? Math.max(0, Math.ceil((until - now) / 1000)) : 0;
}
