import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Payment, Reservation } from '@prisma/client';
import { env } from '../config/env';
import { PrismaService, type Tx } from '../db/prisma.service';
import { APPROVAL_HOURS } from '@tanco/shared';
import { Errors } from '../common/errors';
import { randomToken } from '../common/crypto';
import { OutboxService } from '../core/outbox.service';
import { ReservationStateService } from '../core/reservation-state.service';
import { AuditService, SYSTEM_ACTOR } from '../core/audit.service';
import { PAYMENT_PROVIDER, type PaymentProvider, type PaymentWebhookEvent } from '../integrations/ports';
import { applySubscriptionCheckoutEvent, type CheckoutOutcome } from '../billing/checkout-events';

export type WebhookOutcome =
  | CheckoutOutcome
  | 'ignored_unknown_session'
  | 'duplicate'
  | 'confirmed'
  | 'awaiting_approval'
  | 'already_confirmed'
  | 'refunded_late_payment'
  | 'payment_failed'
  | 'payment_expired'
  | 'recorded';

/**
 * Deposits: checkout sessions, webhooks and refunds. Every provider call goes through the
 * PAYMENT_PROVIDER port (simulated by default, Stripe when PAYMENT_MODE=stripe).
 */
@Injectable()
export class PaymentsService {
  private readonly log = new Logger('Payments');

  constructor(
    private readonly prisma: PrismaService,
    private readonly state: ReservationStateService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  get providerName() {
    return this.provider.name;
  }

  /** Payment row inside the booking transaction; the provider session is created after commit. */
  async createPendingPayment(tx: Tx, reservation: Reservation, amountMinor: number, currency: string) {
    return tx.payment.create({
      data: {
        tenantId: reservation.tenantId,
        reservationId: reservation.id,
        provider: this.provider.name,
        sessionId: `pending_${randomToken(12)}`,
        amountMinor,
        currency,
      },
    });
  }

  /** Create the hosted checkout session for a pending payment (called after the booking tx commits). */
  async startCheckout(args: {
    payment: Payment;
    tenant: { id: string; slug: string; name: string };
    manageToken: string;
    partySize: number;
    customerEmail?: string | null;
    /** Checkout line description; defaults to the restaurant deposit wording. */
    description?: string;
  }) {
    const base = env().PUBLIC_BOOKING_URL;
    const session = await this.provider.createCheckout({
      tenantId: args.tenant.id,
      reservationId: args.payment.reservationId,
      paymentId: args.payment.id,
      amountMinor: args.payment.amountMinor,
      currency: args.payment.currency,
      description: args.description ?? `Deposit for ${args.partySize} guests at ${args.tenant.name}`,
      customerEmail: args.customerEmail,
      successUrl: `${base}/manage/${args.manageToken}?paid=1`,
      cancelUrl: `${base}/${args.tenant.slug}?payment=cancelled`,
    });
    await this.prisma.tenantTx(args.tenant.id, (tx) =>
      tx.payment.update({ where: { id: args.payment.id }, data: { sessionId: session.sessionId } }),
    );
    return session;
  }

  /**
   * Refund a paid deposit in full (cancellation, or payment that arrived after the hold expired).
   * Runs inside the caller's tx: the row is claimed first (SUCCEEDED -> REFUNDED) so concurrent
   * callers cannot refund twice; if the provider call fails the whole tx rolls back.
   */
  async refundIfPaid(tx: Tx, reservationId: string, reason: string): Promise<Payment | null> {
    const paid = await tx.payment.findFirst({ where: { reservationId, status: 'SUCCEEDED' }, orderBy: { createdAt: 'desc' } });
    if (!paid) return null;
    const claimed = await tx.payment.updateMany({
      where: { id: paid.id, status: 'SUCCEEDED' },
      data: { status: 'REFUNDED', refundedMinor: paid.amountMinor },
    });
    if (claimed.count !== 1) return null;
    await this.provider.refund({ sessionId: paid.sessionId, amountMinor: paid.amountMinor, reason });
    const reservation = await tx.reservation.findUniqueOrThrow({ where: { id: reservationId } });
    await this.audit.record(tx, paid.tenantId, SYSTEM_ACTOR, 'payment.refunded', 'Payment', paid.id, { status: 'SUCCEEDED' }, { status: 'REFUNDED', refundedMinor: paid.amountMinor, reason });
    await this.outbox.emit(tx, paid.tenantId, 'payment.refunded.v1', {
      reservationId,
      paymentId: paid.id,
      amountMinor: paid.amountMinor,
      version: reservation.version,
    });
    return tx.payment.findUniqueOrThrow({ where: { id: paid.id } });
  }

  /**
   * Webhook entry point. Verifies the signature over the raw bytes, de-duplicates by provider
   * event id (Payment.providerEventIds, under a row lock), and is safe for repeated and
   * out-of-order delivery: a completed payment always wins over an earlier failed/expired event.
   */
  async handleWebhook(providerParam: string, rawBody: Buffer | undefined, headers: Record<string, string | string[] | undefined>) {
    if (providerParam !== this.provider.name) throw Errors.notFound('Payment provider');
    if (!rawBody || rawBody.length === 0) throw Errors.badSignature();
    let event: PaymentWebhookEvent;
    try {
      event = this.provider.verifyWebhook(rawBody, headers);
    } catch (e) {
      if (e instanceof SyntaxError) throw Errors.badSignature();
      throw e;
    }
    if (!event?.id || !event.sessionId) throw Errors.validation([{ path: 'event', message: 'Missing id or sessionId' }]);
    const outcome = await this.applyEvent(event);
    return { received: true as const, outcome };
  }

  async applyEvent(event: PaymentWebhookEvent): Promise<WebhookOutcome> {
    const found = await this.prisma.system.payment.findUnique({
      where: { sessionId: event.sessionId },
      select: { id: true, tenantId: true },
    });
    if (!found) {
      // Not a booking deposit: maybe a subscription payment (same provider, same verified webhook).
      const outcome = await applySubscriptionCheckoutEvent(this.prisma, this.audit, event);
      if (outcome === 'ignored_unknown_session') this.log.warn(`Webhook ${event.id} for unknown session ${event.sessionId}`);
      return outcome;
    }

    return this.prisma.tenantTx(found.tenantId, async (tx) => {
      // Serialise concurrent deliveries of events for the same payment.
      await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${found.id} FOR UPDATE`;
      const payment = await tx.payment.findUniqueOrThrow({ where: { id: found.id } });
      if (payment.providerEventIds.includes(event.id)) return 'duplicate';
      await tx.payment.update({ where: { id: payment.id }, data: { providerEventIds: { push: event.id } } });

      const reservation = await tx.reservation.findUniqueOrThrow({ where: { id: payment.reservationId } });

      switch (event.type) {
        case 'checkout.session.completed':
          return this.onCompleted(tx, payment, reservation);
        case 'payment_failed':
        case 'checkout.session.expired': {
          const to = event.type === 'payment_failed' ? 'FAILED' : 'EXPIRED';
          // Only an unpaid payment can fail/expire; a late failure after success is ignored.
          if (payment.status === 'REQUIRES_PAYMENT') {
            await tx.payment.update({ where: { id: payment.id }, data: { status: to } });
            await this.audit.record(tx, payment.tenantId, SYSTEM_ACTOR, `payment.${to.toLowerCase()}`, 'Payment', payment.id, { status: payment.status }, { status: to });
          }
          // The booking is left alone: it expires with its hold (the diner may retry payment).
          return to === 'FAILED' ? 'payment_failed' : 'payment_expired';
        }
        default:
          return 'recorded';
      }
    });
  }

  private async onCompleted(tx: Tx, payment: Payment, reservation: Reservation): Promise<WebhookOutcome> {
    if (payment.status === 'SUCCEEDED' || payment.status === 'REFUNDED' || payment.status === 'PARTIALLY_REFUNDED') {
      return reservation.status === 'CONFIRMED' ? 'already_confirmed' : 'recorded';
    }
    await tx.payment.update({ where: { id: payment.id }, data: { status: 'SUCCEEDED' } });
    await this.audit.record(tx, payment.tenantId, SYSTEM_ACTOR, 'payment.succeeded', 'Payment', payment.id, { status: payment.status }, { status: 'SUCCEEDED' });

    if (reservation.status === 'PENDING_PAYMENT' || reservation.status === 'HELD') {
      // Even if the hold time has passed, the inventory is still allocated until the reservation
      // is actually EXPIRED, so confirming is safe. Services that need approval wait for staff.
      const service = reservation.serviceId
        ? await tx.service.findUnique({ where: { id: reservation.serviceId }, select: { requiresApproval: true } })
        : null;
      const now = new Date();
      const after = service?.requiresApproval
        ? await this.state.transition(tx, reservation, 'PENDING_APPROVAL', SYSTEM_ACTOR, {
            reason: 'payment received, awaiting approval',
            now,
            extra: { holdExpiresAt: null, approvalExpiresAt: new Date(now.getTime() + APPROVAL_HOURS * 3_600_000) },
          })
        : await this.state.transition(tx, reservation, 'CONFIRMED', SYSTEM_ACTOR, {
            reason: 'deposit paid',
            now,
            extra: { holdExpiresAt: null },
          });
      await this.outbox.emit(tx, payment.tenantId, 'payment.succeeded.v1', {
        reservationId: reservation.id,
        paymentId: payment.id,
        amountMinor: payment.amountMinor,
        version: after.version,
      });
      return after.status === 'CONFIRMED' ? 'confirmed' : 'awaiting_approval';
    }
    if (['CONFIRMED', 'SEATED', 'CHECKED_IN', 'COMPLETED', 'PENDING_APPROVAL'].includes(reservation.status)) {
      await this.outbox.emit(tx, payment.tenantId, 'payment.succeeded.v1', {
        reservationId: reservation.id,
        paymentId: payment.id,
        amountMinor: payment.amountMinor,
        version: reservation.version,
      });
      return 'already_confirmed';
    }
    // EXPIRED / CANCELLED / NO_SHOW / REJECTED: the inventory may be gone. Never confirm; give the money back.
    await this.refundIfPaid(tx, reservation.id, `payment received after booking was ${reservation.status.toLowerCase()}`);
    return 'refunded_late_payment';
  }
}
