import { DateTime } from 'luxon';

/** "America/Chicago" -> "Chicago", "America/Argentina/Buenos_Aires" -> "Buenos Aires". */
export function cityFromZone(zone: string): string {
  const last = zone.split('/').pop() ?? zone;
  return last.replace(/_/g, ' ');
}

export function inZone(iso: string, zone: string): DateTime {
  return DateTime.fromISO(iso, { zone: 'utc' }).setZone(zone);
}

/** 7:00 PM */
export function formatTime(iso: string, zone: string): string {
  return inZone(iso, zone).toFormat('h:mm a');
}

/** Thu, Jun 10, 2027 */
export function formatDate(iso: string, zone: string): string {
  return inZone(iso, zone).toFormat('ccc, LLL d, yyyy');
}

/** Thursday, June 10 */
export function formatLongDate(localDate: string): string {
  return DateTime.fromISO(localDate).toFormat('cccc, LLLL d');
}

export function formatDateTime(iso: string, zone: string): string {
  return inZone(iso, zone).toFormat('ccc, LLL d · h:mm a');
}

/** Today's local date (YYYY-MM-DD) in a zone. */
export function todayIn(zone: string): string {
  return DateTime.now().setZone(zone).toISODate()!;
}

export function addDays(localDate: string, days: number): string {
  return DateTime.fromISO(localDate).plus({ days }).toISODate()!;
}

/** Local date + HH:mm in a zone -> ISO UTC instant. */
export function localToIso(localDate: string, hhmm: string, zone: string): string {
  return DateTime.fromISO(`${localDate}T${hhmm}`, { zone }).toUTC().toISO()!;
}

/** HH:mm (24h) -> 7:00 PM */
export function hhmmLabel(hhmm: string): string {
  return DateTime.fromFormat(hhmm, 'HH:mm').toFormat('h:mm a');
}

export function formatMoney(minor: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(minor / 100);
  } catch {
    return `${(minor / 100).toFixed(2)} ${currency}`;
  }
}

/** Minutes from local midnight for an instant, in a zone (can exceed 1440 after midnight). */
export function minutesOfDay(iso: string, zone: string, localDate: string): number {
  const dt = inZone(iso, zone);
  const base = DateTime.fromISO(localDate, { zone }).startOf('day');
  return Math.round(dt.diff(base, 'minutes').minutes);
}

export function relativeFromNow(iso: string): string {
  return DateTime.fromISO(iso).toRelative() ?? '';
}

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
