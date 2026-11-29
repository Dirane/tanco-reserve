/** Duration helpers for RESOURCE_WINDOW services (lengths are multiples of the base duration). */

export function durationOptions(base: number, max: number | null | undefined, limit = 48): number[] {
  if (!Number.isFinite(base) || base <= 0) return [];
  const top = Math.max(base, max ?? base);
  const out: number[] = [];
  for (let m = base; m <= top && out.length < limit; m += base) out.push(m);
  return out;
}

export function splitDuration(minutes: number): { hours: number; minutes: number; days: number } {
  const days = minutes >= 1440 && minutes % 1440 === 0 ? minutes / 1440 : 0;
  return { days, hours: Math.floor(minutes / 60), minutes: minutes % 60 };
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(Math.max(n, min), Math.max(min, max));
}
