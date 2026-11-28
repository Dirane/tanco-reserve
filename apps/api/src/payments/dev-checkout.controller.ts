import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { env } from '../config/env';
import { PrismaService } from '../db/prisma.service';
import { Errors } from '../common/errors';
import { randomToken } from '../common/crypto';
import { SimulatedPaymentProvider } from '../integrations/payment/simulated-payment.provider';
import type { PaymentWebhookEvent } from '../integrations/ports';
import { PaymentsService } from './payments.service';

export const simCheckoutEnabled = () => env().PAYMENT_MODE === 'simulated' && env().NODE_ENV !== 'production';

/**
 * Hosted checkout page backend for the simulated provider (the "Stripe test mode" stand-in).
 * Pay/Decline build a webhook event, sign it like the provider would, and push it through the
 * same verify + apply path as a real POST /v1/webhooks/payments/simulated.
 * Only active when PAYMENT_MODE=simulated and NODE_ENV != production (404 otherwise).
 */
@Controller('v1/dev/sim/checkout')
export class DevCheckoutController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
  ) {}

  private async session(id: string) {
    if (!simCheckoutEnabled()) throw Errors.notFound();
    const s = await this.prisma.system.simCheckoutSession.findUnique({ where: { id } });
    if (!s) throw Errors.notFound('Checkout session');
    return s;
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    const s = await this.session(id);
    const restaurant = await this.prisma.system.restaurant.findUnique({ where: { id: s.restaurantId }, select: { name: true } });
    return {
      id: s.id,
      amount_minor: s.amountMinor,
      currency: s.currency,
      description: s.description,
      status: s.status,
      restaurant_name: restaurant?.name ?? null,
      success_url: s.successUrl,
      cancel_url: s.cancelUrl,
    };
  }

  @Post(':id/pay')
  @HttpCode(200)
  async pay(@Param('id') id: string) {
    const s = await this.session(id);
    if (s.status === 'PAID') return { status: 'PAID', redirect_url: s.successUrl };
    if (s.status !== 'OPEN') throw Errors.policy(`Checkout session is ${s.status.toLowerCase()}`);
    await this.prisma.system.simCheckoutSession.update({ where: { id }, data: { status: 'PAID' } });
    await this.deliver({ id: `evt_sim_${randomToken(12)}`, type: 'checkout.session.completed', sessionId: id, amountMinor: s.amountMinor });
    return { status: 'PAID', redirect_url: s.successUrl };
  }

  @Post(':id/decline')
  @HttpCode(200)
  async decline(@Param('id') id: string) {
    const s = await this.session(id);
    if (s.status === 'PAID') throw Errors.policy('Checkout session is already paid');
    await this.prisma.system.simCheckoutSession.update({ where: { id }, data: { status: 'DECLINED' } });
    await this.deliver({ id: `evt_sim_${randomToken(12)}`, type: 'payment_failed', sessionId: id, amountMinor: s.amountMinor });
    return { status: 'DECLINED', redirect_url: s.cancelUrl };
  }

  /** In-process webhook delivery, signed and verified exactly like an HTTP one. */
  private async deliver(event: PaymentWebhookEvent) {
    const body = JSON.stringify(event);
    await this.payments.handleWebhook('simulated', Buffer.from(body), { 'tanco-signature': SimulatedPaymentProvider.sign(body) });
  }
}
