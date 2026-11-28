/** Reservation life cycle (spec §7 state machine, restaurant naming). */
export const RESERVATION_STATUSES = [
  'HELD',
  'PENDING_PAYMENT',
  'CONFIRMED',
  'SEATED',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
  'EXPIRED',
] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

/** Allowed transitions. Anything not listed is rejected by ReservationStateService. */
export const TRANSITIONS: Record<ReservationStatus, readonly ReservationStatus[]> = {
  HELD: ['PENDING_PAYMENT', 'CONFIRMED', 'EXPIRED', 'CANCELLED'],
  PENDING_PAYMENT: ['CONFIRMED', 'EXPIRED', 'CANCELLED'],
  CONFIRMED: ['SEATED', 'CANCELLED', 'NO_SHOW'],
  SEATED: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
  EXPIRED: [],
};

/** Statuses that occupy a table (their allocation is active). */
export const ACTIVE_STATUSES: readonly ReservationStatus[] = [
  'HELD',
  'PENDING_PAYMENT',
  'CONFIRMED',
  'SEATED',
];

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
  'payment.succeeded.v1',
  'payment.refunded.v1',
  'auth.mfa_code.v1',
  'member.invited.v1',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];
