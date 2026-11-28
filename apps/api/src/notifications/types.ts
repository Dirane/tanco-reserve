export const NOTIFICATION_TYPES = [
  'confirmed',
  'pending_payment',
  'rescheduled',
  'cancelled',
  'cancelled_restaurant',
  'reminder_24h',
  'payment_receipt',
  'refund',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
export type NotificationChannel = 'email' | 'sms';

/** Payload of a send-notification / send-reminder job. (reservationId, type, channel, version) is the dedupe key. */
export interface NotificationJob {
  restaurantId: string;
  reservationId: string;
  type: NotificationType;
  channel: NotificationChannel;
  version: number;
  /** Extra values from the outbox event (amountMinor, paymentId, checkoutUrl). */
  data?: Record<string, unknown>;
}

/** Everything a template may use. Snake_case names match the template variables in the docs. */
export interface NotificationContext {
  reservation_id: string;
  reference: string;
  status: string;
  version: number;
  guest_name: string;
  guest_email: string | null;
  guest_phone: string | null;
  sms_consent: boolean;
  email_invalid: boolean;
  party_size: number;
  start: Date;
  end: Date;
  local_date: string;
  local_date_label: string;
  local_date_short: string;
  local_time: string;
  local_time_label: string;
  timezone: string;
  location: string | null;
  note: string | null;
  cancel_reason: string | null;
  manage_url: string;
  ics_url: string;
  restaurant: { id: string; name: string; phone: string | null; email: string | null; accent_color: string; logo_url: string | null; address: string | null; time_zone: string };
  /** Formatted money for deposit / receipt / refund emails. */
  amount?: { minor: number; currency: string; formatted: string };
  checkout_url?: string;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}
