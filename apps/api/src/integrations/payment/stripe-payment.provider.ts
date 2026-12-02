import Stripe from 'stripe';
import { Errors } from '../../common/errors';
import type { CheckoutRequest, CheckoutSession, PaymentProvider, PaymentWebhookEvent } from '../ports';

/** The slice of the Stripe SDK this adapter uses (lets tests pass a mock). */
export type StripeClient = Pick<Stripe, 'checkout' | 'refunds' | 'webhooks'>;

/** Stripe Checkout sessions expire after at least 30 minutes (Stripe's minimum). */
const SESSION_TTL_SECONDS = 30 * 60;

/** Stripe events this adapter understands. Subscribe the webhook endpoint to exactly these. */
export const STRIPE_WEBHOOK_EVENTS = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
] as const;

/**
 * Live payment provider: Stripe Checkout (hosted page), same flow as the simulated provider.
 * Metadata carries tenantId / reservationId / paymentId so webhooks can be matched.
 */
export class StripePaymentProvider implements PaymentProvider {
  readonly name = 'stripe' as const;

  constructor(
    private readonly stripe: StripeClient,
    private readonly webhookSecret: string,
  ) {}

  async createCheckout(req: CheckoutRequest): Promise<CheckoutSession> {
    const metadata: Record<string, string> = req.subscriptionCheckoutId
      ? { tenantId: req.tenantId, subscriptionCheckoutId: req.subscriptionCheckoutId }
      : { tenantId: req.tenantId, reservationId: req.reservationId ?? '', paymentId: req.paymentId ?? '' };
    const ref = req.subscriptionCheckoutId ?? req.paymentId ?? req.reservationId ?? '';
    const session = await this.stripe.checkout.sessions.create(
      {
        mode: 'payment',
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: req.currency.toLowerCase(),
              unit_amount: req.amountMinor,
              product_data: { name: req.description },
            },
          },
        ],
        customer_email: req.customerEmail ?? undefined,
        success_url: req.successUrl,
        cancel_url: req.cancelUrl,
        client_reference_id: req.subscriptionCheckoutId ?? req.reservationId,
        metadata,
        payment_intent_data: { metadata },
        expires_at: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
      },
      { idempotencyKey: `checkout_${ref}` },
    );
    if (!session.url) throw new Error('Stripe did not return a checkout URL');
    return { sessionId: session.id, checkoutUrl: session.url };
  }

  async getCheckoutUrl(sessionId: string): Promise<string | null> {
    const s = await this.stripe.checkout.sessions.retrieve(sessionId);
    return s.url ?? null;
  }

  async refund(args: { sessionId: string; amountMinor: number; reason?: string }) {
    const session = await this.stripe.checkout.sessions.retrieve(args.sessionId);
    const pi = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
    if (!pi) throw new Error(`Stripe session ${args.sessionId} has no payment to refund`);
    const refund = await this.stripe.refunds.create(
      { payment_intent: pi, amount: args.amountMinor, reason: 'requested_by_customer', metadata: { note: args.reason ?? '' } },
      { idempotencyKey: `refund_${args.sessionId}_${args.amountMinor}` },
    );
    return { refundId: refund.id };
  }

  verifyWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): PaymentWebhookEvent {
    const sig = headers['stripe-signature'];
    if (!sig) throw Errors.badSignature();
    let event: Stripe.Event;
    try {
      event = this.stripe.webhooks.constructEvent(rawBody, Array.isArray(sig) ? sig[0]! : sig, this.webhookSecret);
    } catch {
      throw Errors.badSignature();
    }
    return mapStripeEvent(event);
  }
}

/** Translate a verified Stripe event into the provider-neutral PaymentWebhookEvent. */
export function mapStripeEvent(event: Stripe.Event): PaymentWebhookEvent {
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const s = event.data.object;
      // A completed session with a delayed payment method is not paid yet; wait for async_payment_succeeded.
      if (event.type === 'checkout.session.completed' && s.payment_status === 'unpaid') {
        throw new Error(`Stripe session ${s.id} completed but unpaid; waiting for async payment`);
      }
      return { id: event.id, type: 'checkout.session.completed', sessionId: s.id, amountMinor: s.amount_total ?? undefined };
    }
    case 'checkout.session.async_payment_failed':
      return { id: event.id, type: 'payment_failed', sessionId: event.data.object.id };
    case 'checkout.session.expired':
      return { id: event.id, type: 'checkout.session.expired', sessionId: event.data.object.id };
    default:
      throw new Error(
        `Unsupported Stripe event "${event.type}". Subscribe the webhook only to: ${STRIPE_WEBHOOK_EVENTS.join(', ')}`,
      );
  }
}
