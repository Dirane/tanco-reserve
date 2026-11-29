import { DateTime } from 'luxon';
import { addMonths, daysBetween, plusDays } from './dates';

/** Price band 0..2 relative to the visible min/max (for shading; the price is also printed). */
export function priceBand(price: number, min: number, max: number): 0 | 1 | 2 {
  if (max <= min) return 0;
  const r = (price - min) / (max - min);
  return r < 1 / 3 ? 0 : r < 2 / 3 ? 1 : 2;
}

/** Calendar request covering the visible month and the next (stays cross month ends), capped at 62 days. */
export function calendarWindow(month: string, today: string, lastDay: string): { from: string; days: number } {
  const first = `${month}-01`;
  const from = first < today ? today : first;
  const endOfNext = plusDays(`${addMonths(month, 2)}-01`, -1);
  const end = endOfNext > lastDay ? lastDay : endOfNext;
  return { from, days: Math.max(0, Math.min(62, daysBetween(from, end) + 1)) };
}

export function formatStayDates(checkIn: string, checkOut: string): string {
  const a = DateTime.fromISO(checkIn);
  const b = DateTime.fromISO(checkOut);
  return a.year === b.year ? `${a.toFormat('ccc, LLL d')} – ${b.toFormat('ccc, LLL d, yyyy')}` : `${a.toFormat('LLL d, yyyy')} – ${b.toFormat('LLL d, yyyy')}`;
}
