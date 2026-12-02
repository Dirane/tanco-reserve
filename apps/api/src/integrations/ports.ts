/**
 * Integration ports. Each third party sits behind one of these interfaces with two
 * implementations: a simulated one (works now, no keys) and a live one (real keys later).
 * The *_MODE environment variables pick the implementation at boot.
 */

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');
export const EMAIL_SENDER = Symbol('EMAIL_SENDER');
export const SMS_PROVIDER = Symbol('SMS_PROVIDER');
export const CALENDAR_PROVIDER = Symbol('CALENDAR_PROVIDER');

export interface CheckoutRequest {
  tenantId: string;
  /** Booking deposits: the reservation and payment. Subscription payments leave these out and set `subscriptionCheckoutId`. */
  reservationId?: string;
  paymentId?: string;
  subscriptionCheckoutId?: string;
  amountMinor: number;
  currency: string;
  description: string;
  customerEmail?: string | null;
  successUrl: string;
  cancelUrl: string;
}

export interface CheckoutSession {
  sessionId: string;
  checkoutUrl: string;
}

export type PaymentEventType = 'checkout.session.completed' | 'checkout.session.expired' | 'payment_failed' | 'refund.succeeded';

export interface PaymentWebhookEvent {
  id: string; // provider event id (de-duplication)
  type: PaymentEventType;
  sessionId: string;
  amountMinor?: number;
}

export interface PaymentProvider {
  readonly name: 'simulated' | 'stripe';
  createCheckout(req: CheckoutRequest): Promise<CheckoutSession>;
  refund(args: { sessionId: string; amountMinor: number; reason?: string }): Promise<{ refundId: string }>;
  /** Optional: hosted checkout URL for an existing session (used by the deposit-link email). */
  getCheckoutUrl?(sessionId: string): Promise<string | null>;
  /** Verify signature over the raw body; return the parsed event or throw. */
  verifyWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): PaymentWebhookEvent;
}

export interface EmailMessage {
  tenantId?: string | null;
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: { filename: string; content: string; contentType: string }[];
  tags?: Record<string, string>;
}

export interface EmailSender {
  readonly name: 'simulated' | 'smtp' | 'ses';
  send(msg: EmailMessage): Promise<{ messageId: string }>;
}

export interface SmsMessage {
  tenantId?: string | null;
  to: string;
  body: string;
}

export interface SmsProvider {
  readonly name: 'simulated' | 'twilio';
  send(msg: SmsMessage): Promise<{ messageId: string }>;
}

export interface CalendarEvent {
  uid: string;
  title: string;
  description: string;
  location?: string | null;
  start: Date;
  end: Date;
  timeZone: string;
  url?: string;
  /** Optional: CANCELLED produces an .ics that removes the event from the diner's calendar. */
  status?: 'CONFIRMED' | 'CANCELLED';
  /** Optional: bump on every change so calendar apps replace the earlier copy (use Reservation.version). */
  sequence?: number;
}

export interface CalendarProvider {
  readonly name: 'ics' | 'google';
  /** Always available: an RFC 5545 .ics file (free, no account needed). */
  toIcs(ev: CalendarEvent): string;
  pushEvent(tenantId: string, ev: CalendarEvent): Promise<{ externalEventId: string } | null>;
  updateEvent(tenantId: string, externalEventId: string, ev: CalendarEvent): Promise<void>;
  deleteEvent(tenantId: string, externalEventId: string): Promise<void>;
  listBusy(tenantId: string, from: Date, to: Date): Promise<{ start: Date; end: Date }[]>;
}
