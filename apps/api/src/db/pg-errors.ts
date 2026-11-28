/** PostgreSQL error helpers. 23P01 = exclusion_violation (our no_double_booking rule). */
export function pgCode(e: unknown): string | undefined {
  const err = e as { code?: string; meta?: { code?: string }; message?: string; cause?: unknown };
  if (!err) return undefined;
  if (err.meta?.code) return err.meta.code;
  if (typeof err.code === 'string' && /^[0-9A-Z]{5}$/.test(err.code)) return err.code;
  const m = /code: "?([0-9A-Z]{5})"?|SqlState\(E?([0-9A-Z]{5})\)/.exec(String(err.message ?? ''));
  return m?.[1] ?? m?.[2];
}

export function isExclusionViolation(e: unknown): boolean {
  return pgCode(e) === '23P01' || /no_double_booking|exclusion constraint/i.test(String((e as Error)?.message));
}
