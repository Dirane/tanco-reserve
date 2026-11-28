import { icsUidFor } from '../../public/ics';
import type { CalendarEvent } from '../ports';

/** One place that turns a reservation into a calendar event (.ics attachment, Google push, /ics download). */
export function reservationCalendarEvent(r: {
  id: string;
  startAt: Date;
  endAt: Date;
  partySize: number;
  version: number;
  status?: string;
  guestName?: string | null;
  manageUrl?: string;
  restaurant: { name: string; address?: string | null; phone?: string | null; timeZone: string };
  audience?: 'guest' | 'restaurant';
}): CalendarEvent {
  const reference = `TR-${r.id.slice(-6).toUpperCase()}`;
  const guests = `${r.partySize} ${r.partySize === 1 ? 'guest' : 'guests'}`;
  const title =
    r.audience === 'restaurant' ? `${r.guestName ?? 'Guest'} (${guests}) ${reference}` : `Table at ${r.restaurant.name} (${guests})`;
  const description = [
    `Reservation ${reference} for ${guests}${r.guestName ? `, name: ${r.guestName}` : ''}.`,
    r.restaurant.phone ? `Restaurant phone: ${r.restaurant.phone}` : null,
    r.manageUrl ? `Change or cancel: ${r.manageUrl}` : null,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    uid: icsUidFor(r.id),
    title,
    description,
    location: r.restaurant.address ?? null,
    start: r.startAt,
    end: r.endAt,
    timeZone: r.restaurant.timeZone,
    url: r.manageUrl,
    status: r.status === 'CANCELLED' ? 'CANCELLED' : 'CONFIRMED',
    sequence: r.version,
  };
}
