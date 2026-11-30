/** Reservation life cycle (spec §4 state machine; SEATED is the restaurant name for CHECKED_IN). */
export const RESERVATION_STATUSES = [
  'HELD',
  'PENDING_PAYMENT',
  'PENDING_APPROVAL',
  'CONFIRMED',
  'SEATED',
  'CHECKED_IN',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
  'EXPIRED',
  'REJECTED',
] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

/** Allowed transitions. Anything not listed is rejected by ReservationStateService. */
export const TRANSITIONS: Record<ReservationStatus, readonly ReservationStatus[]> = {
  HELD: ['PENDING_PAYMENT', 'PENDING_APPROVAL', 'CONFIRMED', 'EXPIRED', 'CANCELLED'],
  PENDING_PAYMENT: ['CONFIRMED', 'PENDING_APPROVAL', 'EXPIRED', 'CANCELLED'],
  PENDING_APPROVAL: ['CONFIRMED', 'REJECTED', 'EXPIRED', 'CANCELLED'],
  CONFIRMED: ['SEATED', 'CHECKED_IN', 'CANCELLED', 'NO_SHOW'],
  SEATED: ['COMPLETED'],
  CHECKED_IN: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
  EXPIRED: [],
  REJECTED: [],
};

/** Statuses that occupy inventory (their table/resource allocations are active, their seats count). */
export const ACTIVE_STATUSES: readonly ReservationStatus[] = [
  'HELD',
  'PENDING_PAYMENT',
  'PENDING_APPROVAL',
  'CONFIRMED',
  'SEATED',
  'CHECKED_IN',
];

/** Statuses a customer may still cancel themselves (before the cutoff). */
export const SELF_CANCELLABLE_STATUSES: readonly ReservationStatus[] = ['HELD', 'PENDING_PAYMENT', 'PENDING_APPROVAL', 'CONFIRMED'];

/* ---------- Universal booking (docs/universal-design.md) ---------- */

export const BOOKING_MODELS = ['TABLE_PARTY', 'TIME_SLOT', 'CAPACITY_SESSION', 'RESOURCE_WINDOW', 'NIGHTLY_STAY'] as const;
export type BookingModel = (typeof BOOKING_MODELS)[number];
/** Models booked through Service rows (everything except restaurant tables). */
export const SERVICE_MODELS = ['TIME_SLOT', 'CAPACITY_SESSION', 'RESOURCE_WINDOW', 'NIGHTLY_STAY'] as const;
export type ServiceModel = (typeof SERVICE_MODELS)[number];

export const PRICE_UNITS = ['FLAT', 'PER_PERSON', 'PER_UNIT_TIME', 'PER_NIGHT'] as const;
export type PriceUnit = (typeof PRICE_UNITS)[number];

export const PAYMENT_MODES = ['FREE', 'PAY_ON_ARRIVAL', 'DEPOSIT', 'FULL_PREPAY'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const RESOURCE_TYPES = ['STAFF', 'ROOM', 'CHAIR', 'BAY', 'EQUIPMENT', 'VEHICLE', 'COURT', 'DESK', 'VENUE', 'UNIT', 'OTHER'] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];

export const INDUSTRIES = [
  'restaurant',
  'salon',
  'medical',
  'consulting',
  'education',
  'fitness',
  'hotel',
  'rental',
  'auto',
  'events',
  'real_estate',
  'government',
] as const;
export type Industry = (typeof INDUSTRIES)[number];

export const WAITLIST_STATUSES = ['WAITING', 'OFFERED', 'BOOKED', 'EXPIRED', 'CANCELLED'] as const;
export type WaitlistStatus = (typeof WAITLIST_STATUSES)[number];

export const INTAKE_FIELD_TYPES = ['text', 'textarea', 'select', 'checkbox', 'number', 'date'] as const;
export type IntakeFieldType = (typeof INTAKE_FIELD_TYPES)[number];

/** Approval requests expire if staff do not act (spec: PENDING_APPROVAL -> EXPIRED). */
export const APPROVAL_HOURS = 48;
/** A waitlist offer holds the freed inventory this long. */
export const WAITLIST_OFFER_MINUTES = 30;
/** Max days returned by one sessions / stay-calendar query. */
export const MAX_RANGE_DAYS = 31;

export function canTransition(from: ReservationStatus, to: ReservationStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export const ROLES = ['OWNER', 'MANAGER', 'HOST'] as const;
export type Role = (typeof ROLES)[number];

export const RESTAURANT_STATUSES = ['DRAFT', 'LIVE', 'SUSPENDED'] as const;
export type RestaurantStatus = (typeof RESTAURANT_STATUSES)[number];

export const BOOKING_SOURCES = ['WIDGET', 'HOSTED', 'PHONE', 'WALK_IN', 'STAFF'] as const;
export type BookingSource = (typeof BOOKING_SOURCES)[number];

/** Stable machine-readable error codes returned in the API error envelope. */
export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'SLOT_UNAVAILABLE',
  'HOLD_EXPIRED',
  'POLICY_VIOLATION',
  'INVALID_TRANSITION',
  'IDEMPOTENCY_CONFLICT',
  'RESTAURANT_NOT_LIVE',
  'TENANT_DISABLED',
  'ORIGIN_NOT_ALLOWED',
  'ACCOUNT_LOCKED',
  'PASSWORD_CHANGE_REQUIRED',
  'RATE_LIMITED',
  'WEBHOOK_SIGNATURE_INVALID',
  'INTERNAL_ERROR',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const HOLD_MINUTES = 7;
export const PAYMENT_HOLD_MINUTES = 15;
export const NO_SHOW_GRACE_MINUTES = 15;
export const CONSENT_VERSION = '2026-11-v1';

/** Outbox event types (versioned, spec §12). */
export const EVENT_TYPES = [
  'reservation.confirmed.v1',
  'reservation.pending_payment.v1',
  'reservation.rescheduled.v1',
  'reservation.cancelled.v1',
  'reservation.status_changed.v1',
  'reservation.pending_approval.v1',
  'reservation.approved.v1',
  'reservation.rejected.v1',
  'session.cancelled.v1',
  'waitlist.joined.v1',
  'waitlist.offered.v1',
  'webhook.test.v1',
  'payment.succeeded.v1',
  'payment.refunded.v1',
  'auth.mfa_code.v1',
  'member.invited.v1',
  'booking.link_requested.v1',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];
