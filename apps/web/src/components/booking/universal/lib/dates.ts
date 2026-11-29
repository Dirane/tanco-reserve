import { DateTime } from 'luxon';

/** Pure local-date helpers for the service pickers (all dates are YYYY-MM-DD in the business zone). */

const d = (iso: string) => DateTime.fromISO(iso, { zone: 'UTC' });
const fmt = (dt: DateTime) => dt.toISODate()!;

export function plusDays(date: string, days: number): string {
  return fmt(d(date).plus({ days }));
}

/** Whole days from a to b (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round(d(b).diff(d(a), 'days').days);
}

/** Next `count` bookable days starting today, never past today + maxDaysAhead. */
export function dateStrip(today: string, maxDaysAhead: number, count = 14): string[] {
  const n = Math.max(1, Math.min(count, maxDaysAhead + 1));
  return Array.from({ length: n }, (_, i) => plusDays(today, i));
}

/** Monday of the ISO week containing `date`. */
export function weekStart(date: string): string {
  return fmt(d(date).startOf('week'));
}

/**
 * The week window to load for the session list: Monday..Sunday of the anchor's week,
 * clipped so it never starts before today or ends past the booking window.
 */
export function weekWindow(anchor: string, today: string, maxDaysAhead: number): { from: string; to: string; weekOf: string } {
  const monday = weekStart(anchor);
  const last = plusDays(today, maxDaysAhead);
  const from = monday < today ? today : monday;
  const sunday = plusDays(monday, 6);
  const to = sunday > last ? last : sunday;
  return { from, to: to < from ? from : to, weekOf: monday };
}

/** Month grid (Monday-first) for 'YYYY-MM'. Cells outside the month are null. */
export function monthGrid(month: string): (string | null)[][] {
  const first = DateTime.fromISO(`${month}-01`, { zone: 'UTC' });
  const lead = first.weekday - 1; // Monday = 1
  const days = first.daysInMonth ?? 30;
  const cells: (string | null)[] = [...Array<null>(lead).fill(null), ...Array.from({ length: days }, (_, i) => fmt(first.plus({ days: i })))];
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function addMonths(month: string, n: number): string {
  return DateTime.fromISO(`${month}-01`, { zone: 'UTC' }).plus({ months: n }).toFormat('yyyy-MM');
}

export interface StayRange {
  checkIn: string | null;
  checkOut: string | null;
}

export type RangeIssue = 'arrivalNotAllowed' | 'minNights' | 'maxNights' | 'unavailable' | null;

/**
 * Date-range picking: the first pick is the arrival, the second the departure.
 * Picking on/before the arrival (or after a complete range) starts over.
 */
export function pickRangeDate(
  range: StayRange,
  date: string,
  opts: { minNights: number; maxNights: number; arrivalAllowed: (date: string) => boolean; nightAvailable?: (date: string) => boolean },
): { range: StayRange; issue: RangeIssue } {
  const startOver = () =>
    opts.arrivalAllowed(date) ? { range: { checkIn: date, checkOut: null }, issue: null } : { range, issue: 'arrivalNotAllowed' as const };
  if (!range.checkIn || range.checkOut || date <= range.checkIn) return startOver();
  const nights = daysBetween(range.checkIn, date);
  if (nights > opts.maxNights) return { range, issue: 'maxNights' };
  if (nights < opts.minNights) return { range, issue: 'minNights' };
  if (opts.nightAvailable) {
    for (let i = 0; i < nights; i++) if (!opts.nightAvailable(plusDays(range.checkIn, i))) return { range, issue: 'unavailable' };
  }
  return { range: { checkIn: range.checkIn, checkOut: date }, issue: null };
}

/** Is `date` a night inside the range (arrival inclusive, departure exclusive)? */
export function isNightInRange(date: string, range: StayRange): boolean {
  return !!range.checkIn && !!range.checkOut && date >= range.checkIn && date < range.checkOut;
}

/** Keyboard navigation for the month grid (WAI-ARIA date picker pattern). */
export function moveDate(date: string, key: string): string | null {
  const dt = d(date);
  switch (key) {
    case 'ArrowLeft':
      return fmt(dt.minus({ days: 1 }));
    case 'ArrowRight':
      return fmt(dt.plus({ days: 1 }));
    case 'ArrowUp':
      return fmt(dt.minus({ days: 7 }));
    case 'ArrowDown':
      return fmt(dt.plus({ days: 7 }));
    case 'Home':
      return fmt(dt.startOf('week'));
    case 'End':
      return fmt(dt.endOf('week'));
    case 'PageUp':
      return fmt(dt.minus({ months: 1 }));
    case 'PageDown':
      return fmt(dt.plus({ months: 1 }));
    default:
      return null;
  }
}

export function clampDate(date: string, min: string, max: string): string {
  return date < min ? min : date > max ? max : date;
}

/** Group items by their local date in `zone`, preserving order. */
export function groupByLocalDate<T extends { start: string }>(items: T[], zone: string): { date: string; items: T[] }[] {
  const out: { date: string; items: T[] }[] = [];
  for (const it of items) {
    const date = DateTime.fromISO(it.start, { zone: 'utc' }).setZone(zone).toISODate()!;
    const g = out.at(-1);
    if (g && g.date === date) g.items.push(it);
    else out.push({ date, items: [it] });
  }
  return out;
}
