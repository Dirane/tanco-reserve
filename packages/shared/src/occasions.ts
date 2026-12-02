import type { Industry } from './constants';

/**
 * Special occasions a customer can mark a booking with (e.g. a birthday dinner), so the business can prepare.
 * Optional, one per booking. Shown to customers only for business types where it makes sense.
 */
export const OCCASIONS = ['birthday', 'anniversary', 'date_night', 'business', 'celebration', 'other'] as const;
export type Occasion = (typeof OCCASIONS)[number];

export const OCCASION_INDUSTRIES: readonly Industry[] = ['restaurant', 'salon', 'hotel', 'events', 'rental'];

/** Does the booking page offer the occasion choice for this business type? (No industry = restaurant.) */
export function offersOccasions(industry: string | null | undefined): boolean {
  return (OCCASION_INDUSTRIES as readonly string[]).includes(industry || 'restaurant');
}

/** English labels (emails, exports). The web app has its own translated labels. */
export const OCCASION_LABELS: Record<Occasion, string> = {
  birthday: 'Birthday',
  anniversary: 'Anniversary',
  date_night: 'Date night',
  business: 'Business',
  celebration: 'Celebration',
  other: 'Special occasion',
};

export function occasionLabel(o: string | null | undefined): string | null {
  return o && o in OCCASION_LABELS ? OCCASION_LABELS[o as Occasion] : null;
}
