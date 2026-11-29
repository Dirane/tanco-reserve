import { DateTime } from 'luxon';

/**
 * Pure helpers for the nightly-rate calendar (Rates screen). Dates are local `YYYY-MM-DD` strings
 * in the tenant's time zone, so no zone conversion happens here.
 */

export interface MonthCell {
  date: string;
  inMonth: boolean;
  weekday: number; // 1 = Monday … 7 = Sunday (ISO)
}

/** Monday-first 6×7 grid for a `YYYY-MM` month. */
export function monthGrid(month: string): MonthCell[] {
  const first = DateTime.fromISO(`${month}-01`);
  const start = first.minus({ days: first.weekday - 1 });
  return Array.from({ length: 42 }, (_, i) => {
    const d = start.plus({ days: i });
    return { date: d.toISODate()!, inMonth: d.month === first.month, weekday: d.weekday };
  });
}

export function monthBounds(month: string): { from: string; to: string } {
  const first = DateTime.fromISO(`${month}-01`);
  return { from: first.toISODate()!, to: first.endOf('month').toISODate()! };
}

export function shiftMonth(month: string, delta: number): string {
  return DateTime.fromISO(`${month}-01`).plus({ months: delta }).toFormat('yyyy-MM');
}

/** Inclusive list of dates between a and b (any order). */
export function dateRange(a: string, b: string): string[] {
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  const out: string[] = [];
  for (let d = DateTime.fromISO(lo); d.toISODate()! <= hi; d = d.plus({ days: 1 })) out.push(d.toISODate()!);
  return out;
}

/** Hotel weekend = nights of Friday and Saturday. */
export function isWeekendNight(date: string): boolean {
  const wd = DateTime.fromISO(date).weekday;
  return wd === 5 || wd === 6;
}

export function weekendsInMonth(month: string): string[] {
  const { from, to } = monthBounds(month);
  return dateRange(from, to).filter(isWeekendNight);
}

/**
 * Click selection on the calendar: plain click toggles one date and sets the anchor;
 * shift-click selects the whole range from the anchor (added to the selection).
 */
export function applyClick(selected: readonly string[], anchor: string | null, date: string, shift: boolean): { selected: string[]; anchor: string } {
  const set = new Set(selected);
  if (shift && anchor) {
    for (const d of dateRange(anchor, date)) set.add(d);
    return { selected: [...set].sort(), anchor };
  }
  if (set.has(date)) set.delete(date);
  else set.add(date);
  return { selected: [...set].sort(), anchor: date };
}

/** Body for `PUT /services/{id}/rates`: price in minor units, or null to clear the override. */
export function ratesPayload(dates: readonly string[], priceMinor: number | null): { rates: { date: string; priceMinor: number | null }[] } {
  return { rates: [...new Set(dates)].sort().map((date) => ({ date, priceMinor })) };
}

/** Effective price per date: override when present, else the base price. */
export function effectivePrices(dates: readonly string[], base: number, overrides: ReadonlyMap<string, number>): Map<string, { price: number; overridden: boolean }> {
  return new Map(dates.map((d) => [d, overrides.has(d) ? { price: overrides.get(d)!, overridden: true } : { price: base, overridden: false }]));
}
