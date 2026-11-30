/**
 * Response and request shapes. Public API = snake_case (customer-facing, stable), admin API = camelCase.
 * Fields the SDK doesn't model are still present at runtime: every type allows extra keys.
 */
export type ISODate = string; // 2027-06-10
export type ISOInstant = string; // 2027-06-10T23:00:00.000Z
export type BookingModel = 'TABLE_PARTY' | 'TIME_SLOT' | 'CAPACITY_SESSION' | 'RESOURCE_WINDOW' | 'NIGHTLY_STAY';
export type ReservationStatus =
  | 'HELD'
  | 'PENDING_PAYMENT'
  | 'PENDING_APPROVAL'
  | 'CONFIRMED'
  | 'SEATED'
  | 'CHECKED_IN'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NO_SHOW'
  | 'EXPIRED'
  | 'REJECTED'
  | (string & {});

type Open = Record<string, unknown>;

export interface Money {
  amount_minor: number;
  currency: string;
}

export interface PublicService extends Open {
  id: string;
  name: string;
  model: Exclude<BookingModel, 'TABLE_PARTY'>;
  description?: string | null;
  category?: string | null;
  duration_minutes: number;
  max_quantity: number;
  payment_mode: 'FREE' | 'PAY_ON_ARRIVAL' | 'DEPOSIT' | 'FULL_PREPAY' | (string & {});
  requires_approval: boolean;
  price: Money & { unit: string };
  staff: { id: string; name: string }[];
  intake_fields: { key: string; label: string; type: string; required: boolean; options?: string[] }[];
}

export interface Catalog extends Open {
  restaurant: Open & { name: string; slug?: string; time_zone: string; status?: string };
  booking_model: BookingModel;
  services: PublicService[];
  policy?: { consent_version: string; text: string };
}

export interface Slot extends Open {
  start: ISOInstant;
  end: ISOInstant;
  label_local: string;
  remaining?: number;
}

export interface Availability extends Open {
  date: ISODate;
  time_zone?: string;
  slots: Slot[];
  /** Set when the day can't be booked (CLOSED, FULLY_BOOKED, TOO_SOON…); `slots` is then empty. */
  reason?: string | null;
}

/** Table booking (restaurants). */
export interface TableHoldInput {
  tenant: string;
  start: ISOInstant;
  party_size: number;
  area_id?: string;
}

/** Appointment / class / rental / stay. Give `start`, or `session_id`, or `check_in` + `check_out`. */
export interface ServiceHoldInput {
  tenant: string;
  service_id: string;
  quantity?: number;
  start?: ISOInstant;
  duration_minutes?: number;
  resource_id?: string;
  session_id?: string;
  check_in?: ISODate;
  check_out?: ISODate;
}

export interface Hold extends Open {
  hold_token: string;
  expires_at: ISOInstant;
  deposit_required?: boolean;
  deposit?: Money | null;
}

export interface Guest {
  name: string;
  email?: string;
  phone?: string;
  marketing_consent?: boolean;
  sms_consent?: boolean;
}

export interface ConfirmInput {
  hold_token: string;
  guest: Guest;
  note?: string;
  policy_accepted: true;
  consent_version: string;
  custom_fields?: Record<string, string | number | boolean>;
}

export interface PublicBooking extends Open {
  reference: string;
  status: ReservationStatus;
  start: ISOInstant;
  end: ISOInstant;
  time_zone: string;
  can_cancel?: boolean;
  can_reschedule?: boolean;
}

export interface ConfirmResult extends Open {
  status: ReservationStatus;
  booking: PublicBooking;
  manage_token: string;
  manage_url: string;
  /** Present when payment is due (HTTP 202): send the customer here. */
  checkout_url?: string;
}

export interface WaitlistJoinInput {
  tenant: string;
  service_id?: string;
  session_id?: string;
  date: ISODate;
  party_size: number;
  preferred_from?: string;
  preferred_to?: string;
  guest: { name: string; email?: string; phone?: string };
  note?: string;
}

/* ---------- admin ---------- */

export interface LoginResult extends Open {
  accessToken?: string;
  mfaRequired?: boolean;
  challengeId?: string;
  memberships?: { restaurantId: string; restaurantName: string; role: 'OWNER' | 'MANAGER' | 'HOST' }[];
}

export interface Page<T> extends Open {
  items: T[];
  nextCursor?: string | null;
}

export interface AdminService extends Open {
  id: string;
  name: string;
  model: Exclude<BookingModel, 'TABLE_PARTY'>;
  active: boolean;
  onlineBookable: boolean;
  priceMinor: number;
  currency: string;
  links?: { resourceId: string; role: string; resourceName?: string; resourceType?: string }[];
}

export interface AdminResource extends Open {
  id: string;
  name: string;
  type: string;
  active: boolean;
}

export interface WebhookEndpoint extends Open {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  /** Only in the create and rotate responses. Store it; it is never shown again. */
  secret?: string;
}

export interface WebhookDelivery extends Open {
  id: string;
  eventId: string;
  eventType: string;
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'DEAD';
  attempts: number;
}
