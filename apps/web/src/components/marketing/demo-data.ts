import { BedDouble, Bike, Car, Dumbbell, Scissors, Stethoscope, Utensils, type LucideIcon } from 'lucide-react';

/** Seeded demo businesses (apps/api/prisma/seed.ts). Names are business data, so they are not translated. */
export type DemoBusiness = { slug: string; name: string; kind: string; offer: string; icon: LucideIcon };

export const DEMO_BUSINESSES: DemoBusiness[] = [
  { slug: 'bella-trattoria', name: 'Bella Trattoria', kind: 'Restaurant', offer: 'Tables for 1–12, deposits for large groups', icon: Utensils },
  { slug: 'luxe-hair-studio', name: 'Luxe Hair Studio', kind: 'Hair salon', offer: 'Cuts and colour with the stylist you choose', icon: Scissors },
  { slug: 'bright-smile-dental', name: 'Bright Smile Dental', kind: 'Dental clinic', offer: 'Check-ups booked with a dentist and a room', icon: Stethoscope },
  { slug: 'peak-fitness', name: 'Peak Fitness', kind: 'Fitness studio', offer: 'Group classes with limited spaces and a waitlist', icon: Dumbbell },
  { slug: 'harbor-view-inn', name: 'Harbor View Inn', kind: 'Hotel', offer: 'Nightly stays with weekend rates', icon: BedDouble },
  { slug: 'city-bike-rentals', name: 'City Bike Rentals', kind: 'Bike rental', offer: 'Bikes by the hour, as many as you need', icon: Bike },
  { slug: 'sparkle-auto-spa', name: 'Sparkle Auto Spa', kind: 'Car care', offer: 'Washes and detailing in a free bay', icon: Car },
];

/** Demo sign-ins shown on /login when demo mode is on. */
export const DEMO_ACCOUNTS: { email: string; label: string }[] = [
  { email: 'owner@demo.tanco', label: 'Owner of every demo business (asks for a code)' },
  { email: 'manager@demo.tanco', label: 'Bella Trattoria · manager' },
  { email: 'host@demo.tanco', label: 'Bella Trattoria · host' },
  { email: 'manager@salon.demo.tanco', label: 'Luxe Hair Studio · manager' },
  { email: 'manager@dental.demo.tanco', label: 'Bright Smile Dental · manager' },
  { email: 'manager@fitness.demo.tanco', label: 'Peak Fitness · manager' },
  { email: 'manager@hotel.demo.tanco', label: 'Harbor View Inn · manager' },
  { email: 'manager@bikes.demo.tanco', label: 'City Bike Rentals · manager' },
  { email: 'manager@auto.demo.tanco', label: 'Sparkle Auto Spa · manager' },
];

/** Demo helpers (seeded accounts, dev inbox links) are shown unless NEXT_PUBLIC_DEMO_MODE=false. */
export const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE !== 'false';
