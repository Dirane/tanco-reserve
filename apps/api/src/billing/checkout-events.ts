import { Logger } from '@nestjs/common';
import type { Prisma, SubscriptionCheckout } from '@prisma/client';
import { termEnd } from '@tanco/shared';
import type { PrismaService } from '../db/prisma.service';
import type { AuditService } from '../core/audit.service';
import type { PaymentWebhookEvent } from '../integrations/ports';

type Db = Prisma.TransactionClient;
export type CheckoutOutcome = 'activated' | 'duplicate' | 'already_paid' | 'amount_mismatch' | 'payment_failed' | 'payment_expired' | 'recorded' | 'ignored_unknown_session';

const log = new Logger('BillingCheckout');

/**
 * Provider webhook for a subscription payment (same verified, signed endpoint as booking deposits).
 * De-duplicated by event id under a row lock, safe for repeats and out-of-order delivery (a completed payment
 * wins over an earlier expiry). The plan starts only here — never from the browser's return to the success page —
 * and only when the amount paid is exactly the amount the server asked for.
 */
export async function applySubscriptionCheckoutEvent(prisma: PrismaService, audit: AuditService, event: PaymentWebhookEvent, now = new Date()): Promise<CheckoutOutcome> {
  const found = await prisma.system.subscriptionCheckout.findUnique({ where: { sessionId: event.sessionId }, select: { id: true, tenantId: true } });
  if (!found) return 'ignored_unknown_session';
  return prisma.tenantTx(found.tenantId, async (tx) => {
    await tx.$queryRaw`SELECT id FROM "SubscriptionCheckout" WHERE id = ${found.id} FOR UPDATE`;
    const c = await tx.subscriptionCheckout.findUniqueOrThrow({ where: { id: found.id } });
    if (c.providerEventIds.includes(event.id)) return 'duplicate';
    await tx.subscriptionCheckout.update({ where: { id: c.id }, data: { providerEventIds: { push: event.id } } });
    const actor = { type: 'SYSTEM' as const };
    switch (event.type) {
      case 'checkout.session.completed': {
        if (c.status === 'PAID') return 'already_paid';
        if (event.amountMinor !== undefined && event.amountMinor !== c.totalMinor) {
          log.error(`checkout ${c.id}: paid ${event.amountMinor}, expected ${c.totalMinor}`);
          await tx.subscriptionCheckout.update({ where: { id: c.id }, data: { status: 'FAILED' } });
          await audit.record(tx, c.tenantId, actor, 'billing.payment_mismatch', 'SubscriptionCheckout', c.id, { totalMinor: c.totalMinor }, { paidMinor: event.amountMinor });
          return 'amount_mismatch';
        }
        await activateFromCheckout(tx, audit, c, now);
        return 'activated';
      }
      case 'payment_failed':
      case 'checkout.session.expired': {
        const to = event.type === 'payment_failed' ? 'FAILED' : 'EXPIRED';
        if (c.status === 'OPEN') {
          await tx.subscriptionCheckout.update({ where: { id: c.id }, data: { status: to } });
          await audit.record(tx, c.tenantId, actor, `billing.payment_${to.toLowerCase()}`, 'SubscriptionCheckout', c.id, { status: 'OPEN' }, { status: to });
        }
        return to === 'FAILED' ? 'payment_failed' : 'payment_expired';
      }
      default:
        return 'recorded';
    }
  });
}

/**
 * The paid checkout becomes the business's plan: a new (or returning) subscription for the paid period, with the
 * plan's free days added on a first subscription; or, if a plan is already running, the paid period is added to it.
 * Writes the paid bill and counts the promotion use. Runs inside the caller's tenant transaction.
 */
export async function activateFromCheckout(tx: Db, audit: AuditService, c: SubscriptionCheckout, now = new Date()) {
  const sub = await tx.subscription.findUnique({ where: { tenantId: c.tenantId } });
  const running = sub && sub.status !== 'CANCELED';
  const start = running && sub.currentPeriodEnd > now ? sub.currentPeriodEnd : now;
  const bonusDays = sub ? 0 : c.bonusDays;
  const end = termEnd(start, c.months, bonusDays);
  const promo = c.promotionId ? await tx.promotion.findUnique({ where: { id: c.promotionId } }) : null;
  // Discounted months the code still has after this period (null = every period).
  const promoLeft = promo ? (promo.durationMonths === null ? null : promo.durationMonths - c.promoMonths) : null;
  const promoData = promo
    ? promoLeft === null || promoLeft > 0
      ? { promotionId: promo.id, discountBillsLeft: promoLeft }
      : { promotionId: null, discountBillsLeft: null }
    : running
      ? {}
      : { promotionId: null, discountBillsLeft: null };
  const data = {
    planId: c.planId,
    status: 'ACTIVE' as const,
    priceMinor: c.priceMinor,
    currency: c.currency,
    termMonths: c.months,
    termDiscountPercent: c.termDiscountPercent,
    trialUsed: true,
    cancelAtPeriodEnd: false,
    canceledAt: null,
    ...(running ? { currentPeriodEnd: end } : { currentPeriodStart: start, currentPeriodEnd: end }),
    ...promoData,
  };
  const saved = sub
    ? await tx.subscription.update({ where: { id: sub.id }, data: { ...data, ...(promo ? { usedPromotionIds: { push: promo.id } } : {}) } })
    : await tx.subscription.create({ data: { tenantId: c.tenantId, ...data, currentPeriodStart: start, currentPeriodEnd: end, usedPromotionIds: promo ? [promo.id] : [] } });
  if (promo) await tx.$executeRaw`UPDATE "Promotion" SET "redemptionCount" = "redemptionCount" + 1, "updatedAt" = now() WHERE "id" = ${promo.id}`;
  await tx.subscriptionInvoice.create({
    data: {
      tenantId: c.tenantId,
      subscriptionId: saved.id,
      planName: c.planName,
      periodStart: start,
      periodEnd: end,
      amountMinor: c.subtotalMinor,
      discountMinor: c.termDiscountMinor + c.promoDiscountMinor,
      totalMinor: c.totalMinor,
      currency: c.currency,
      promotionCode: c.promotionCode,
      status: 'PAID',
      paidAt: now,
    },
  });
  await tx.subscriptionCheckout.update({ where: { id: c.id }, data: { status: 'PAID', paidAt: now } });
  await audit.record(tx, c.tenantId, c.createdById ? { type: 'USER', id: c.createdById } : { type: 'SYSTEM' }, running ? 'billing.extended' : 'billing.subscribed', 'Subscription', saved.id, sub ? { status: sub.status, planId: sub.planId } : undefined, {
    planId: c.planId,
    months: c.months,
    totalMinor: c.totalMinor,
    promotion: c.promotionCode,
    periodEnd: end.toISOString(),
  });
}
