import { Injectable, Inject } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { env } from '../../config/env';
import { PrismaService } from '../../db/prisma.service';
import { randomToken, safeEqual } from '../../common/crypto';
import { Errors } from '../../common/errors';
import type { CheckoutRequest, CheckoutSession, PaymentProvider, PaymentWebhookEvent } from '../ports';

/**
 * Simulated payment provider: same flow as Stripe Checkout.
 * createCheckout stores a session and returns a hosted page URL (/sim/checkout/:id).
 * The page's Pay/Decline buttons call the dev endpoint, which posts a signed webhook
 * to /v1/webhooks/payments/simulated, exactly like Stripe would.
 * Signature header: tanco-signature: t=<unix>,v1=<hex hmac-sha256 of "t.body">
 */
@Injectable()
export class SimulatedPaymentProvider implements PaymentProvider {
  readonly name = 'simulated' as const;

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async createCheckout(req: CheckoutRequest): Promise<CheckoutSession> {
    const sessionId = `cs_sim_${randomToken(18)}`;
    await this.prisma.system.simCheckoutSession.create({
      data: {
        id: sessionId,
        tenantId: req.tenantId,
        amountMinor: req.amountMinor,
        currency: req.currency,
        description: req.description,
        successUrl: req.successUrl,
        cancelUrl: req.cancelUrl,
        metadata: req.subscriptionCheckoutId
          ? { subscriptionCheckoutId: req.subscriptionCheckoutId }
          : { reservationId: req.reservationId ?? null, paymentId: req.paymentId ?? null },
      },
    });
    return { sessionId, checkoutUrl: `${env().PUBLIC_BOOKING_URL}/sim/checkout/${sessionId}` };
  }

  async getCheckoutUrl(sessionId: string): Promise<string | null> {
    return `${env().PUBLIC_BOOKING_URL}/sim/checkout/${sessionId}`;
  }

  async refund(args: { sessionId: string; amountMinor: number }) {
    return { refundId: `re_sim_${randomToken(12)}_${args.amountMinor}` };
  }

  static sign(body: string, secret = env().SIM_PAYMENT_WEBHOOK_SECRET, t = Math.floor(Date.now() / 1000)) {
    const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
    return `t=${t},v1=${v1}`;
  }

  verifyWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): PaymentWebhookEvent {
    const header = String(headers['tanco-signature'] ?? '');
    const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]));
    const t = Number(parts.t);
    if (!parts.v1 || !Number.isFinite(t) || Math.abs(Date.now() / 1000 - t) > 300) throw Errors.badSignature();
    const expected = createHmac('sha256', env().SIM_PAYMENT_WEBHOOK_SECRET).update(`${t}.${rawBody.toString('utf8')}`).digest('hex');
    if (!safeEqual(expected, parts.v1)) throw Errors.badSignature();
    const body = JSON.parse(rawBody.toString('utf8')) as PaymentWebhookEvent;
    return body;
  }
}
