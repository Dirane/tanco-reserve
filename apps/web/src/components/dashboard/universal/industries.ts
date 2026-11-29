import {
  BedDouble,
  Bike,
  Briefcase,
  Car,
  Dumbbell,
  GraduationCap,
  House,
  Landmark,
  PartyPopper,
  Scissors,
  Stethoscope,
  Utensils,
  type LucideIcon,
} from 'lucide-react';
import type { Industry } from '@tanco/shared';

export const INDUSTRY_ICONS: Record<Industry, LucideIcon> = {
  restaurant: Utensils,
  salon: Scissors,
  medical: Stethoscope,
  consulting: Briefcase,
  education: GraduationCap,
  fitness: Dumbbell,
  hotel: BedDouble,
  rental: Bike,
  auto: Car,
  events: PartyPopper,
  real_estate: House,
  government: Landmark,
};

export const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'JPY', 'SGD', 'AED', 'ZAR', 'NGN', 'KES', 'INR', 'BRL', 'MXN'] as const;

/** All IANA zones the browser knows (fallback: a short list). */
export function timeZones(): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (k: string) => string[] };
  try {
    const list = intl.supportedValuesOf?.('timeZone');
    if (list?.length) return list;
  } catch {
    /* older browsers */
  }
  return ['UTC', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'Europe/London', 'Europe/Berlin', 'Europe/Paris', 'Africa/Lagos', 'Asia/Dubai', 'Asia/Singapore', 'Australia/Sydney'];
}

/** A sensible currency for a time zone (only a guess; the user can change it). */
export function currencyForZone(zone: string): string {
  if (zone === 'Europe/London') return 'GBP';
  if (zone.startsWith('Europe/')) return 'EUR';
  if (zone.startsWith('Australia/')) return 'AUD';
  if (zone === 'Africa/Lagos') return 'NGN';
  if (zone === 'Africa/Nairobi') return 'KES';
  if (zone === 'Asia/Dubai') return 'AED';
  if (zone === 'Asia/Singapore') return 'SGD';
  if (zone === 'Asia/Kolkata' || zone === 'Asia/Calcutta') return 'INR';
  if (zone === 'America/Toronto' || zone === 'America/Vancouver') return 'CAD';
  return 'USD';
}
