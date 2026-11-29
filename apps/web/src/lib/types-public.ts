/**
 * Public (snake_case) types for the universal booking API — docs/universal-design.md §6.
 * The restaurant shapes in `./types` stay unchanged; these extend them for service tenants.
 */
import type { BookingModel, Industry, IntakeField, PaymentMode, PriceUnit, Quote, ReservationStatus, ServiceModel, WaitlistStatus } from '@tanco/shared';
import type { Catalog, Money, PublicBooking } from './types';

export type { BookingModel, Industry, IntakeField, PaymentMode, PriceUnit, Quote, ServiceModel, WaitlistStatus };

export interface PublicStaff {
  id: string;
  name: string;
}

export interface PublicService {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  model: ServiceModel;
  duration_minutes: number;
  max_duration_minutes: number | null;
  price: { amount_minor: number; currency: string; unit: PriceUnit };
  tax_rate_bps: number;
  payment_mode: PaymentMode;
  deposit_minor: number | null;
  deposit_percent: number | null;
  requires_approval: boolean;
  max_quantity: number;
  min_nights: number;
  max_nights: number;
  check_in_time: string;
  check_out_time: string;
  fulfillment: 'IN_PERSON' | 'VIRTUAL';
  cancel_cutoff_minutes: number;
  max_days_ahead: number;
  intake_fields: IntakeField[];
  staff: PublicStaff[];
}

/** Catalog for any tenant. Restaurants keep `areas`/`rules`; service tenants add `services`. */
export interface UniversalCatalog extends Omit<Catalog, 'areas' | 'rules' | 'restaurant'> {
  restaurant: Catalog['restaurant'] & { industry?: Industry | string };
  booking_model?: 'TABLE_PARTY' | 'SERVICES';
  services?: PublicService[];
  areas?: Catalog['areas'];
  rules?: Catalog['rules'];
  /** Origins allowed to frame the booking pages (CSP frame-ancestors). Optional in the contract. */
  embed_origins?: string[];
}

export type ServiceReason =
  | 'OUTSIDE_BOOKING_WINDOW'
  | 'CLOSED'
  | 'NO_RESOURCES'
  | 'QUANTITY_TOO_LARGE'
  | 'INVALID_DURATION'
  | 'INVALID_DATES'
  | 'MIN_NIGHTS'
  | 'MAX_NIGHTS'
  | 'FULLY_BOOKED';

export interface ServiceSlot {
  start: string;
  end: string;
  label_local: string;
  local_time: string;
  remaining: number;
  availability_token?: string;
  quote?: Quote | null;
}

export interface ServiceAvailability {
  service_id: string;
  date: string;
  time_zone: string;
  duration_minutes: number;
  reason: ServiceReason | null;
  slots: ServiceSlot[];
}

export interface PublicSession {
  id: string;
  start: string;
  end: string;
  label_local: string;
  capacity: number;
  remaining: number;
  status: 'SCHEDULED' | 'CANCELLED';
  bookable: boolean;
  /** Instructor / room name. The contract leaves the exact shape open: string or {id,name}. */
  instructor: string | { id?: string; name: string } | null;
}

export interface SessionsResponse {
  sessions: PublicSession[];
}

export interface StayResponse {
  available: boolean;
  rooms_left: number;
  nights: number;
  quote: Quote | null;
  reason: ServiceReason | null;
}

export interface StayCalendarDay {
  date: string;
  rooms_left: number;
  price_minor: number;
  arrival_allowed: boolean;
}

export interface StayCalendarResponse {
  days: StayCalendarDay[];
}

export interface ServiceHold {
  hold_id: string;
  hold_token: string;
  expires_at: string;
  start: string;
  end: string;
  party_size: number;
  quantity?: number;
  service?: { id: string; name: string; model: ServiceModel } | null;
  quote?: Quote | null;
  deposit_required: boolean;
  deposit: Money | null;
  check_in?: string | null;
  check_out?: string | null;
}

/** GET /v1/public/booking-holds/{token}: hold summary for the waitlist claim page. */
export interface HoldSummary extends ServiceHold {
  status?: ReservationStatus;
  label_local?: string;
  time_zone?: string;
  waitlist_offer?: boolean;
  session_id?: string | null;
  duration_minutes?: number | null;
  restaurant?: { slug: string; name: string; time_zone: string };
  resources?: { name: string; type: string }[];
}

export interface PublicServiceBooking extends PublicBooking {
  model?: BookingModel;
  service?: { id: string; name: string; model: ServiceModel } | null;
  quantity?: number;
  duration_minutes?: number | null;
  check_in?: string | null;
  check_out?: string | null;
  quote?: Quote | null;
  resources?: { name: string; type: string }[];
  custom_fields?: Record<string, string | number | boolean> | null;
  approval_expires_at?: string | null;
  reject_reason?: string | null;
}

export interface ServiceConfirmResponse {
  status: ReservationStatus;
  booking: PublicServiceBooking;
  manage_token: string;
  manage_url: string;
  checkout_url?: string;
}

export interface WaitlistJoinResponse {
  reference: string;
  token: string;
  status: WaitlistStatus;
  position: number | null;
}

/** GET /v1/public/waitlist/{token}. Fields beyond reference/status are read defensively. */
export interface WaitlistEntryPublic {
  reference: string;
  token?: string;
  status: WaitlistStatus;
  position?: number | null;
  date: string;
  party_size: number;
  preferred_from?: string | null;
  preferred_to?: string | null;
  guest_name?: string | null;
  service?: { id: string; name: string; model?: ServiceModel } | null;
  /** Present while an offer is open (status OFFERED and the offered hold is still HELD). */
  offer?: { expires_at: string | null; start: string; claim_url: string } | null;
  created_at?: string;
  restaurant?: { slug: string; name: string; time_zone: string; phone?: string | null };
}

export function isServiceCatalog(c: UniversalCatalog | Catalog): c is UniversalCatalog & { services: PublicService[] } {
  const u = c as UniversalCatalog;
  return !!u.booking_model && u.booking_model !== 'TABLE_PARTY' && Array.isArray(u.services);
}

export function isServiceBooking(b: PublicBooking): b is PublicServiceBooking & { model: ServiceModel } {
  const m = (b as PublicServiceBooking).model;
  return !!m && m !== 'TABLE_PARTY';
}
