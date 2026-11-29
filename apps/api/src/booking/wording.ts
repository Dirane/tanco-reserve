import type { BookingModel } from '@prisma/client';

/**
 * Industry-neutral wording shared by .ics files, emails and SMS (pure, no I/O).
 * TABLE_PARTY keeps the original restaurant phrasing.
 */

export type BookingNoun = 'table' | 'appointment' | 'class' | 'stay' | 'rental';

export function nounFor(model: BookingModel): BookingNoun {
  switch (model) {
    case 'TIME_SLOT':
      return 'appointment';
    case 'CAPACITY_SESSION':
      return 'class';
    case 'NIGHTLY_STAY':
      return 'stay';
    case 'RESOURCE_WINDOW':
      return 'rental';
    default:
      return 'table';
  }
}

export interface SummaryInput {
  model: BookingModel;
  serviceName?: string | null;
  staffName?: string | null;
  partySize: number;
  restaurantName: string;
}

/** What was booked, without the business name: "Haircut with Alex", "Stay (Deluxe King)". */
export function bookedWhat(s: Omit<SummaryInput, 'restaurantName'>): string {
  const name = s.serviceName ?? 'Booking';
  switch (s.model) {
    case 'TABLE_PARTY':
      return `Table for ${s.partySize}`;
    case 'NIGHTLY_STAY':
      return `Stay (${name}${s.partySize > 1 ? `, ${s.partySize} rooms` : ''})`;
    case 'CAPACITY_SESSION':
      return `${name}${s.staffName ? ` with ${s.staffName}` : ''}${s.partySize > 1 ? ` (${s.partySize} seats)` : ''}`;
    case 'RESOURCE_WINDOW':
      return `${name}${s.partySize > 1 ? ` × ${s.partySize}` : ''}`;
    default:
      return `${name}${s.staffName ? ` with ${s.staffName}` : ''}`;
  }
}

/** Calendar title: "Table for 4 at Bella", "Haircut with Alex at Luxe Hair Studio", "Stay at Harbor Hotel (Deluxe King)". */
export function bookingSummary(s: SummaryInput): string {
  if (s.model === 'NIGHTLY_STAY') return `Stay at ${s.restaurantName} (${s.serviceName ?? 'room'})`;
  return `${bookedWhat(s)} at ${s.restaurantName}`;
}

/** "guests" / "seats" / "rooms" / "units" label for the party size. */
export function quantityLabel(model: BookingModel): string {
  switch (model) {
    case 'CAPACITY_SESSION':
      return 'Seats';
    case 'NIGHTLY_STAY':
      return 'Rooms';
    case 'RESOURCE_WINDOW':
      return 'Quantity';
    case 'TIME_SLOT':
      return 'People';
    default:
      return 'Guests';
  }
}
