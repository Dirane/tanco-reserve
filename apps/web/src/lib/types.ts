import type { BookingSource, Occasion, ReservationStatus, TenantStatus, Role } from '@tanco/shared';

export type { BookingSource, ReservationStatus, TenantStatus, Role };

/* ---------- Public (snake_case) ---------- */

export interface OpeningHour {
  weekday: number;
  name: string;
  start: string;
  end: string;
}

export interface Catalog {
  tenant: {
    slug: string;
    name: string;
    description: string | null;
    address: string | null;
    phone: string | null;
    time_zone: string;
    status: TenantStatus;
    accent_color: string | null;
    logo_url: string | null;
    industry?: string;
    /** Optional public links for the booking page header (http(s) only, validated by the API). */
    links?: { menu_url: string | null; website_url: string | null; instagram_url: string | null };
  };
  /** Weekly booking hours, local time; ISO weekday 1 = Monday. */
  opening_hours?: OpeningHour[];
  areas: { id: string; name: string }[];
  rules: {
    min_party: number;
    max_party: number;
    max_days_ahead: number;
    slot_minutes: number;
    cancel_cutoff_minutes: number;
    deposit_from_party_size: number | null;
    deposit_per_guest_minor: number;
    currency: string;
  };
  policy: { consent_version: string; text: string };
}

export type AvailabilityReason =
  | 'CLOSED'
  | 'OUTSIDE_BOOKING_WINDOW'
  | 'PARTY_TOO_LARGE'
  | 'PARTY_TOO_SMALL'
  | 'NO_SERVICE'
  | 'NO_TABLE_FITS';

export interface Slot {
  start: string;
  end: string;
  label_local: string;
  local_time: string;
  period: string;
  availability_token?: string;
}

export interface Availability {
  date: string;
  time_zone: string;
  party_size: number;
  turn_minutes: number;
  reason: AvailabilityReason | null;
  phone?: string;
  slots: Slot[];
}

export interface Money {
  amount_minor: number;
  currency: string;
}

export interface Hold {
  hold_id: string;
  hold_token: string;
  expires_at: string;
  start: string;
  end: string;
  party_size: number;
  deposit_required: boolean;
  deposit: Money | null;
}

export interface PublicBooking {
  reference: string;
  status: ReservationStatus;
  start: string;
  end: string;
  local_date: string;
  local_time: string;
  label_local: string;
  time_zone: string;
  party_size: number;
  guest_name: string;
  note: string | null;
  occasion?: Occasion | string | null;
  can_cancel: boolean;
  can_reschedule: boolean;
  cancel_cutoff_at: string | null;
  deposit: (Money & { status: string }) | null;
  tenant: { slug: string; name: string; address: string | null; phone: string | null; time_zone: string };
}

export interface ConfirmBookingResponse {
  status: ReservationStatus;
  booking: PublicBooking;
  manage_token: string;
  manage_url: string;
  checkout_url?: string;
}

export interface SimCheckoutSession {
  id: string;
  amount_minor: number;
  currency: string;
  description: string;
  status: string;
  tenant_name: string;
  success_url: string;
  cancel_url: string;
}

export interface InboxItem {
  id: string;
  channel: 'email' | 'sms' | string;
  to: string;
  subject: string | null;
  body: string | null;
  html: string | null;
  status: string;
  created_at: string;
  /** Simulated email attachments (e.g. the booking's .ics calendar invite), content as sent. */
  attachments?: { filename: string; content_type: string; content: string }[];
}

/* ---------- Auth / admin (camelCase) ---------- */

export interface Membership {
  tenantId: string;
  tenantName: string;
  slug: string;
  role: Role;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

export interface LoginResponse {
  accessToken?: string;
  user?: AuthUser;
  memberships?: Membership[];
  mfaRequired?: boolean;
  challengeId?: string;
  /** Tanco operator: may open the platform console. */
  platformAdmin?: boolean;
  /** Platform console privileges (tenants.view, tenants.suspend, staff.manage, activity.view). */
  platformPermissions?: string[];
  /** Signed in with a temporary password: must choose a new one before anything else. */
  mustChangePassword?: boolean;
}

export interface Tenant {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  timeZone: string;
  status: TenantStatus;
  /** Why Tanco suspended the business; null unless SUSPENDED. */
  suspendedReason?: string | null;
  templateVersion: string | null;
  publicKey: string;
  allowedOrigins: string[];
  accentColor: string | null;
  logoUrl: string | null;
  menuUrl?: string | null;
  websiteUrl?: string | null;
  instagram?: string | null;
  setup: { hasTables: boolean; hasPeriods: boolean; hasRules: boolean; hasPlan?: boolean };
}

export interface Area {
  id: string;
  name: string;
  onlineBookable?: boolean;
  sortOrder?: number;
}

export interface DiningTable {
  id: string;
  areaId: string;
  areaName: string;
  name: string;
  minSeats: number;
  maxSeats: number;
  onlineBookable: boolean;
  active: boolean;
}

export interface ServicePeriod {
  id: string;
  name: string;
  weekday: number;
  startTime: string;
  endTime: string;
}

export interface Closure {
  id: string;
  date: string;
  reason: string | null;
}

export interface BookingRules {
  slotMinutes: number;
  maxDaysAhead: number;
  minNoticeMinutes: number;
  minParty: number;
  maxParty: number;
  cancelCutoffMinutes: number;
  depositFromPartySize: number | null;
  depositPerGuestMinor: number;
  currency: string;
  turnTimes: Record<string, number>;
  revision?: number;
}

export interface AdminBooking {
  id: string;
  reference: string;
  status: ReservationStatus;
  source: BookingSource;
  start: string;
  end: string;
  localTime: string;
  partySize: number;
  tableId: string | null;
  tableName: string | null;
  areaName: string | null;
  note: string | null;
  occasion?: Occasion | string | null;
  guest: { id: string; name: string; email: string | null; phone: string | null; visitCount: number; tags: string[] };
  deposit: { amountMinor: number; currency: string; status: string } | null;
  version: number;
  createdAt: string;
}

export interface BookingsResponse {
  date: string;
  timeZone: string;
  items: AdminBooking[];
  summary: { bookings: number; covers: number; byStatus: Partial<Record<ReservationStatus, number>> };
}

export interface TimelineResponse {
  date: string;
  timeZone: string;
  areas: {
    id: string;
    name: string;
    tables: {
      id: string;
      name: string;
      minSeats: number;
      maxSeats: number;
      bookings: { id: string; start: string; end: string; status: ReservationStatus; guestName: string | null; partySize: number }[];
    }[];
  }[];
}

export interface Guest {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  notes: string | null;
  tags: string[];
  visitCount: number;
  noShowCount: number;
  lastVisitAt: string | null;
}

export interface ReportRow {
  bookings: number;
  covers: number;
  cancellations: number;
  noShows: number;
  online: number;
}

export interface ReportResponse {
  from: string;
  to: string;
  totals: ReportRow & { noShowRate: number };
  days: (ReportRow & { day: string })[];
}

export interface Member {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: Role;
}

export interface WidgetSettings {
  publicKey: string;
  allowedOrigins: string[];
  accentColor: string | null;
  logoUrl: string | null;
  snippet: string;
}

export interface AuditEntry {
  id: string;
  at: string;
  actorType: string;
  actorName: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
}

export interface PaymentRow {
  id: string;
  reservationId: string;
  reference: string;
  guestName: string;
  provider: string;
  amountMinor: number;
  currency: string;
  status: string;
  refundedMinor: number;
  createdAt: string;
}

export interface IntegrationStatus {
  mode: string;
  connected?: boolean;
  status?: string;
  lastSyncAt?: string | null;
}

export interface Integrations {
  payment: IntegrationStatus;
  email: IntegrationStatus;
  sms: IntegrationStatus;
  calendar: IntegrationStatus;
}
