import { Inject, Injectable, Logger } from '@nestjs/common';
import type { BillingTerm, Prisma, Promotion, Subscription, SubscriptionCheckout, SubscriptionPlan } from '@prisma/client';
import {
  addMonth,
  discountFor,
  plansForIndustry,
  quoteTerm,
  termEnd,
  type CheckoutInput,
  promotionProblem,
  PROMOTION_PROBLEM_TEXT,
  type ChoosePlanInput,
  type PlanCreateInput,
  type PlanUpdateInput,
  type PromotionCreateInput,
  type PromotionUpdateInput,
} from '@tanco/shared';
import { PrismaService } from '../db/prisma.service';
import { AuditService, type Actor } from '../core/audit.service';
import { Errors } from '../common/errors';
import { env } from '../config/env';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../integrations/ports';
import { activateFromCheckout } from './checkout-events';

type Db = Prisma.TransactionClient;
const DAY = 86_400_000;
/** How long a hosted checkout stays payable. */
const CHECKOUT_MINUTES = 30;
/** Renewal catch-up limit per run (a worker that was down for months bills one period at a time). */
const MAX_PERIODS_PER_RUN = 3;

export function planView(p: SubscriptionPlan) {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    industry: p.industry,
    priceMinor: p.priceMinor,
    currency: p.currency,
    interval: 'month' as const,
    trialDays: p.trialDays,
    features: p.features,
    includes: p.includes,
    highlighted: p.highlighted,
    active: p.active,
    sortOrder: p.sortOrder,
  };
}

export const termView = (t: BillingTerm) => ({ months: t.months, discountPercent: t.discountPercent, active: t.active });

function checkoutView(c: SubscriptionCheckout) {
  return {
    id: c.id,
    status: c.status,
    planId: c.planId,
    planName: c.planName,
    months: c.months,
    priceMinor: c.priceMinor,
    subtotalMinor: c.subtotalMinor,
    termDiscountMinor: c.termDiscountMinor,
    promoDiscountMinor: c.promoDiscountMinor,
    promotionCode: c.promotionCode,
    totalMinor: c.totalMinor,
    bonusDays: c.bonusDays,
    currency: c.currency,
    checkoutUrl: c.status === 'OPEN' ? c.checkoutUrl : null,
    expiresAt: c.expiresAt.toISOString(),
    paidAt: c.paidAt?.toISOString() ?? null,
  };
}

export function promotionView(p: Promotion) {
  return {
    id: p.id,
    code: p.code,
    description: p.description,
    kind: p.kind,
    value: p.value,
    durationMonths: p.durationMonths,
    planIds: p.planIds,
    startsAt: p.startsAt?.toISOString() ?? null,
    endsAt: p.endsAt?.toISOString() ?? null,
    maxRedemptions: p.maxRedemptions,
    redemptionCount: p.redemptionCount,
    active: p.active,
    createdAt: p.createdAt.toISOString(),
  };
}

type SubWithRelations = Subscription & { plan: SubscriptionPlan; promotion: Promotion | null };

/** The next renewal for a subscription: same period, locked price, period discount, and any discount months left. */
export function nextBill(s: Subscription & { promotion: Promotion | null }) {
  const discounted = s.promotion && (s.discountBillsLeft === null || s.discountBillsLeft > 0) ? s.promotion : null;
  return quoteTerm({ priceMinor: s.priceMinor, months: s.termMonths, termDiscountPercent: s.termDiscountPercent, promo: discounted, promoMonthsLeft: discounted ? s.discountBillsLeft : 0 });
}

function subscriptionView(s: SubWithRelations) {
  const discounted = s.promotion && (s.discountBillsLeft === null || s.discountBillsLeft > 0);
  const discountMinor = discounted ? discountFor(s.priceMinor, s.promotion) : 0;
  return {
    id: s.id,
    status: s.status,
    plan: planView(s.plan),
    priceMinor: s.priceMinor,
    currency: s.currency,
    termMonths: s.termMonths,
    termDiscountPercent: s.termDiscountPercent,
    /** What the next renewal comes to for the whole period (price × months minus discounts). Nothing else is ever added. */
    nextBillMinor: nextBill(s).totalMinor,
    promotion: s.promotion && discounted ? { code: s.promotion.code, description: s.promotion.description, kind: s.promotion.kind, value: s.promotion.value, discountMinor, billsLeft: s.discountBillsLeft } : null,
    currentPeriodStart: s.currentPeriodStart.toISOString(),
    currentPeriodEnd: s.currentPeriodEnd.toISOString(),
    cancelAtPeriodEnd: s.cancelAtPeriodEnd,
    canceledAt: s.canceledAt?.toISOString() ?? null,
    trialUsed: s.trialUsed,
  };
}

const plansOrder = [{ sortOrder: 'asc' as const }, { priceMinor: 'asc' as const }];

/**
 * Subscriptions. A business pays one flat monthly price for its plan; the bill is the plan price minus any promotion
 * discount, and nothing else is ever added (no booking fees, no per-guest fees). Plan changes apply at once and the
 * new price starts with the next bill (no part-month charges or refunds). Cancelling stops renewal at the end of the
 * paid period. Payments are recorded through the simulated provider, like every third party in this project.
 */
@Injectable()
export class BillingService {
  private readonly log = new Logger('Billing');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  private terms(db: Db | PrismaService['system'], activeOnly = true) {
    return db.billingTerm.findMany({ where: activeOnly ? { active: true } : {}, orderBy: { months: 'asc' } });
  }

  /* ---------- Public price list ---------- */

  async publicPlans(industry?: string) {
    const [plans, terms] = await Promise.all([this.prisma.system.subscriptionPlan.findMany({ where: { active: true }, orderBy: plansOrder }), this.terms(this.prisma.system)]);
    return { currency: 'USD', plans: plansForIndustry(plans, industry ?? null).map(planView), terms: terms.map(termView) };
  }

  /* ---------- Business (owner) ---------- */

  async overview(tenantId: string) {
    return this.prisma.tenantTx(tenantId, async (tx) => {
      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { industry: true } });
      const [plans, sub, invoices, terms] = await Promise.all([
        tx.subscriptionPlan.findMany({ where: { active: true }, orderBy: plansOrder }),
        tx.subscription.findUnique({ where: { tenantId }, include: { plan: true, promotion: true } }),
        tx.subscriptionInvoice.findMany({ where: { tenantId }, orderBy: { periodStart: 'desc' }, take: 24 }),
        this.terms(tx),
      ]);
      return {
        industry: tenant.industry,
        subscription: sub ? subscriptionView(sub) : null,
        plans: plansForIndustry(plans, tenant.industry).map(planView),
        terms: terms.map(termView),
        /** A first subscription gets the plan's free days on top of the first paid period. */
        firstSubscription: !sub,
        invoices: invoices.map((i) => ({
          id: i.id,
          planName: i.planName,
          periodStart: i.periodStart.toISOString(),
          periodEnd: i.periodEnd.toISOString(),
          amountMinor: i.amountMinor,
          discountMinor: i.discountMinor,
          totalMinor: i.totalMinor,
          currency: i.currency,
          promotionCode: i.promotionCode,
          status: i.status,
          paidAt: i.paidAt?.toISOString() ?? null,
        })),
      };
    });
  }

  /** What a code would take off this plan's monthly price (no changes made). */
  async previewPromo(tenantId: string, code: string, planId: string) {
    return this.prisma.tenantTx(tenantId, async (tx) => {
      const plan = await this.choosablePlan(tx, tenantId, planId);
      const sub = await tx.subscription.findUnique({ where: { tenantId } });
      const promo = await this.usablePromotion(tx, code, plan.id, sub);
      const discountMinor = discountFor(plan.priceMinor, promo);
      return {
        code: promo.code,
        description: promo.description,
        kind: promo.kind,
        value: promo.value,
        durationMonths: promo.durationMonths,
        priceMinor: plan.priceMinor,
        discountMinor,
        totalMinor: plan.priceMinor - discountMinor,
      };
    });
  }

  /** Start a subscription, change plan, or come back after cancelling. */
  async choose(tenantId: string, actor: Actor, input: ChoosePlanInput) {
    await this.prisma.tenantTx(tenantId, async (tx) => {
      const plan = await this.choosablePlan(tx, tenantId, input.planId);
      const sub = await tx.subscription.findUnique({ where: { tenantId }, include: { promotion: true } });
      const running = sub && sub.status !== 'CANCELED';
      // Starting (or restarting) a plan is paid for first: POST /v1/admin/billing/checkout.
      if (!running) throw Errors.policy('Choose a billing period and pay to start a plan', { next: 'POST /v1/admin/billing/checkout' });

      if (sub.planId === plan.id && !input.promoCode) {
        if (!sub.cancelAtPeriodEnd) throw Errors.policy('You are already on this plan');
        await tx.subscription.update({ where: { id: sub.id }, data: { cancelAtPeriodEnd: false } });
        await this.audit.record(tx, tenantId, actor, 'billing.resumed', 'Subscription', sub.id, { cancelAtPeriodEnd: true }, { cancelAtPeriodEnd: false });
        return;
      }

      const promo = input.promoCode ? await this.usablePromotion(tx, input.promoCode, plan.id, sub) : null;
      if (promo) await this.redeem(tx, promo);

      // Change plan: applies now; the new price starts with the next renewal. A discount that doesn't cover the new plan ends.
      const keepPromo = !promo && sub.promotion && (!sub.promotion.planIds.length || sub.promotion.planIds.includes(plan.id));
      const after = await tx.subscription.update({
        where: { id: sub.id },
        data: {
          planId: plan.id,
          priceMinor: plan.priceMinor,
          cancelAtPeriodEnd: false,
          ...(promo
            ? { promotionId: promo.id, discountBillsLeft: promo.durationMonths, usedPromotionIds: { push: promo.id } }
            : keepPromo
              ? {}
              : { promotionId: null, discountBillsLeft: null }),
        },
      });
      await this.audit.record(tx, tenantId, actor, 'billing.plan_changed', 'Subscription', sub.id, { planId: sub.planId, priceMinor: sub.priceMinor }, { planId: after.planId, priceMinor: after.priceMinor, promotion: promo?.code });
    });
    return this.overview(tenantId);
  }

  /* ---------- Paying for a billing period ---------- */

  /** Plan, period and code checked, and the price worked out (nothing is saved). */
  private async priceCheckout(tx: Db, tenantId: string, input: CheckoutInput) {
    const plan = await this.choosablePlan(tx, tenantId, input.planId);
    const term = await tx.billingTerm.findUnique({ where: { months: input.months } });
    if (!term?.active) throw Errors.validation([{ path: 'months', message: 'This billing period is not offered' }]);
    const sub = await tx.subscription.findUnique({ where: { tenantId } });
    const promo = input.promoCode ? await this.usablePromotion(tx, input.promoCode, plan.id, sub) : null;
    const quote = quoteTerm({ priceMinor: plan.priceMinor, months: term.months, termDiscountPercent: term.discountPercent, promo, bonusDays: sub ? 0 : plan.trialDays });
    return { plan, term, promo, sub, quote };
  }

  /** GET-like price check for the payment step: the same numbers the checkout will charge. */
  async quote(tenantId: string, input: CheckoutInput, now = new Date()) {
    return this.prisma.tenantTx(tenantId, async (tx) => {
      const { plan, term, promo, sub, quote } = await this.priceCheckout(tx, tenantId, input);
      const running = sub && sub.status !== 'CANCELED';
      const start = running && sub.currentPeriodEnd > now ? sub.currentPeriodEnd : now;
      return {
        planId: plan.id,
        planName: plan.name,
        termDiscountPercent: term.discountPercent,
        ...quote,
        currency: plan.currency,
        promotion: promo ? { code: promo.code, kind: promo.kind, value: promo.value, durationMonths: promo.durationMonths } : null,
        periodStart: start.toISOString(),
        periodEnd: termEnd(start, term.months, quote.bonusDays).toISOString(),
      };
    });
  }

  /**
   * Start a payment for a plan and billing period. Returns the provider's hosted checkout page; the plan starts when
   * the provider's signed webhook confirms the payment (never from the browser). A 100% discount needs no payment.
   */
  async startCheckout(tenant: { id: string; name: string }, userId: string, input: CheckoutInput & { returnTo: 'setup' | 'billing' }, now = new Date()) {
    const created = await this.prisma.tenantTx(tenant.id, async (tx) => {
      const { plan, term, promo, sub, quote } = await this.priceCheckout(tx, tenant.id, input);
      if (sub && sub.status !== 'CANCELED' && !sub.cancelAtPeriodEnd && sub.planId !== plan.id)
        throw Errors.policy('You already have a plan. Switch plans in Plan & billing; the new price starts with your next renewal.');
      // The same open payment (same plan, period and code) is reused instead of starting another one.
      const open = await tx.subscriptionCheckout.findFirst({
        where: { tenantId: tenant.id, status: 'OPEN', planId: plan.id, months: term.months, promotionId: promo?.id ?? null, totalMinor: quote.totalMinor, expiresAt: { gt: new Date(now.getTime() + 5 * 60_000) } },
        orderBy: { createdAt: 'desc' },
      });
      if (open?.checkoutUrl) return { checkout: open, fresh: false };
      const checkout = await tx.subscriptionCheckout.create({
        data: {
          tenantId: tenant.id,
          planId: plan.id,
          planName: plan.name,
          months: term.months,
          termDiscountPercent: term.discountPercent,
          promotionId: promo?.id ?? null,
          promotionCode: promo?.code ?? null,
          priceMinor: quote.priceMinor,
          subtotalMinor: quote.subtotalMinor,
          termDiscountMinor: quote.termDiscountMinor,
          promoDiscountMinor: quote.promoDiscountMinor,
          promoMonths: quote.promoMonths,
          totalMinor: quote.totalMinor,
          bonusDays: quote.bonusDays,
          currency: plan.currency,
          expiresAt: new Date(now.getTime() + CHECKOUT_MINUTES * 60_000),
          createdById: userId,
        },
      });
      if (quote.totalMinor === 0) {
        await activateFromCheckout(tx, this.audit, checkout, now);
        return { checkout: await tx.subscriptionCheckout.findUniqueOrThrow({ where: { id: checkout.id } }), fresh: false };
      }
      await this.audit.record(tx, tenant.id, { type: 'USER', id: userId }, 'billing.checkout_started', 'SubscriptionCheckout', checkout.id, undefined, { planId: plan.id, months: term.months, totalMinor: quote.totalMinor });
      return { checkout, fresh: true };
    });
    if (!created.fresh) return checkoutView(created.checkout);

    const c = created.checkout;
    const back = `${env().PUBLIC_BOOKING_URL}${input.returnTo === 'setup' ? '/dashboard/setup' : '/dashboard/settings/billing'}?checkout=${c.id}`;
    const session = await this.provider.createCheckout({
      tenantId: tenant.id,
      subscriptionCheckoutId: c.id,
      amountMinor: c.totalMinor,
      currency: c.currency,
      description: `Tanco Reserve ${c.planName} plan, ${c.months} ${c.months === 1 ? 'month' : 'months'} (${tenant.name})`,
      successUrl: back,
      cancelUrl: `${back}&canceled=1`,
    });
    const saved = await this.prisma.tenantTx(tenant.id, (tx) =>
      tx.subscriptionCheckout.update({ where: { id: c.id }, data: { sessionId: session.sessionId, checkoutUrl: session.checkoutUrl } }),
    );
    return checkoutView(saved);
  }

  /** Status of one payment (the return page polls this until the provider's webhook has arrived). */
  async checkout(tenantId: string, id: string) {
    return this.prisma.tenantTx(tenantId, async (tx) => {
      const c = await tx.subscriptionCheckout.findUnique({ where: { id } });
      if (!c) throw Errors.notFound('Checkout');
      return checkoutView(c);
    });
  }

  /** Add a promotion code to the running subscription (replaces a current discount). */
  async applyPromo(tenantId: string, actor: Actor, code: string) {
    await this.prisma.tenantTx(tenantId, async (tx) => {
      const sub = await tx.subscription.findUnique({ where: { tenantId } });
      if (!sub || sub.status === 'CANCELED') throw Errors.policy('Choose a plan first');
      const promo = await this.usablePromotion(tx, code, sub.planId, sub);
      await this.redeem(tx, promo);
      await tx.subscription.update({ where: { id: sub.id }, data: { promotionId: promo.id, discountBillsLeft: promo.durationMonths, usedPromotionIds: { push: promo.id } } });
      await this.audit.record(tx, tenantId, actor, 'billing.promotion_applied', 'Subscription', sub.id, { promotionId: sub.promotionId }, { promotion: promo.code });
    });
    return this.overview(tenantId);
  }

  async setCancel(tenantId: string, actor: Actor, cancel: boolean) {
    await this.prisma.tenantTx(tenantId, async (tx) => {
      const sub = await tx.subscription.findUnique({ where: { tenantId } });
      if (!sub || sub.status === 'CANCELED') throw Errors.policy('There is no plan to change');
      if (sub.cancelAtPeriodEnd === cancel) return;
      await tx.subscription.update({ where: { id: sub.id }, data: { cancelAtPeriodEnd: cancel } });
      await this.audit.record(tx, tenantId, actor, cancel ? 'billing.cancel_scheduled' : 'billing.resumed', 'Subscription', sub.id, { cancelAtPeriodEnd: !cancel }, { cancelAtPeriodEnd: cancel });
    });
    return this.overview(tenantId);
  }

  private async choosablePlan(tx: Db, tenantId: string, planId: string) {
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { industry: true } });
    const plans = await tx.subscriptionPlan.findMany({ where: { active: true } });
    const plan = plansForIndustry(plans, tenant.industry).find((p) => p.id === planId);
    if (!plan) throw Errors.notFound('Plan');
    return plan;
  }

  private async usablePromotion(tx: Db, code: string, planId: string, sub: Pick<Subscription, 'usedPromotionIds'> | null, now = new Date()) {
    const promo = await tx.promotion.findUnique({ where: { code: code.trim().toUpperCase() } });
    if (!promo) throw Errors.validation([{ path: 'code', message: 'This code is not valid' }]);
    const problem = promotionProblem(promo, planId, now);
    if (problem) throw Errors.validation([{ path: 'code', message: PROMOTION_PROBLEM_TEXT[problem] }]);
    if (sub?.usedPromotionIds.includes(promo.id)) throw Errors.validation([{ path: 'code', message: 'You have already used this code' }]);
    return promo;
  }

  /** Count a redemption; the guarded update makes the last use safe when two businesses race for it. */
  private async redeem(tx: Db, promo: Promotion) {
    const n = await tx.$executeRaw`UPDATE "Promotion" SET "redemptionCount" = "redemptionCount" + 1, "updatedAt" = now()
      WHERE "id" = ${promo.id} AND ("maxRedemptions" IS NULL OR "redemptionCount" < "maxRedemptions")`;
    if (n !== 1) throw Errors.validation([{ path: 'code', message: PROMOTION_PROBLEM_TEXT.usedUp }]);
  }

  /** One renewal bill for the subscription's billing period (locked price, period discount, discount months left). */
  private async bill(tx: Db, sub: Subscription, planName: string, periodStart: Date, periodEnd: Date, now: Date) {
    const promo = sub.promotionId ? await tx.promotion.findUnique({ where: { id: sub.promotionId } }) : null;
    const q = nextBill({ ...sub, promotion: promo });
    await tx.subscriptionInvoice.create({
      data: {
        tenantId: sub.tenantId,
        subscriptionId: sub.id,
        planName,
        periodStart,
        periodEnd,
        amountMinor: q.subtotalMinor,
        discountMinor: q.termDiscountMinor + q.promoDiscountMinor,
        totalMinor: q.totalMinor,
        currency: sub.currency,
        promotionCode: q.promoMonths > 0 && promo ? promo.code : null,
        status: 'PAID',
        paidAt: now,
      },
    });
    if (q.promoMonths > 0 && sub.discountBillsLeft !== null) {
      const left = sub.discountBillsLeft - q.promoMonths;
      await tx.subscription.update({ where: { id: sub.id }, data: left > 0 ? { discountBillsLeft: left } : { discountBillsLeft: null, promotionId: null } });
    }
  }

  /* ---------- Renewal (worker) ---------- */

  /** Bills every subscription whose period has ended, ends cancelled ones, and turns finished trials into paid plans. */
  async renewDue(now = new Date()): Promise<{ renewed: number; canceled: number }> {
    const due = await this.prisma.system.subscription.findMany({
      where: { status: { in: ['TRIALING', 'ACTIVE'] }, currentPeriodEnd: { lte: now } },
      select: { id: true },
      take: 500,
    });
    let renewed = 0;
    let canceled = 0;
    for (const { id } of due) {
      try {
        const r = await this.prisma.system.$transaction(async (tx) => {
          let out: 'renewed' | 'canceled' | null = null;
          for (let i = 0; i < MAX_PERIODS_PER_RUN; i++) {
            const s = await tx.subscription.findUnique({ where: { id }, include: { plan: true } });
            if (!s || s.status === 'CANCELED' || s.currentPeriodEnd > now) break;
            if (s.cancelAtPeriodEnd) {
              await tx.subscription.update({ where: { id }, data: { status: 'CANCELED', canceledAt: s.currentPeriodEnd, cancelAtPeriodEnd: false, promotionId: null, discountBillsLeft: null } });
              await this.audit.record(tx, s.tenantId, { type: 'SYSTEM' }, 'billing.canceled', 'Subscription', id, { status: s.status }, { status: 'CANCELED' });
              out = 'canceled';
              break;
            }
            const start = s.currentPeriodEnd;
            const end = addMonth(start, s.termMonths);
            const claimed = await tx.subscription.updateMany({ where: { id, currentPeriodEnd: start }, data: { status: 'ACTIVE', currentPeriodStart: start, currentPeriodEnd: end } });
            if (claimed.count !== 1) break;
            await this.bill(tx, { ...s, currentPeriodStart: start, currentPeriodEnd: end }, s.plan.name, start, end, now);
            out = 'renewed';
          }
          return out;
        });
        if (r === 'renewed') renewed++;
        if (r === 'canceled') canceled++;
      } catch (e) {
        this.log.error(`renewal failed for subscription ${id}: ${String((e as Error)?.message ?? e)}`);
      }
    }
    return { renewed, canceled };
  }

  /* ---------- Tanco staff (platform console) ---------- */

  async platformOverview() {
    const db = this.prisma.system;
    const [plans, promotions, counts, subs, tenants, terms] = await Promise.all([
      db.subscriptionPlan.findMany({ orderBy: [{ industry: { sort: 'asc', nulls: 'first' } }, ...plansOrder] }),
      db.promotion.findMany({ orderBy: { createdAt: 'desc' } }),
      db.subscription.groupBy({ by: ['planId', 'status'], _count: { _all: true } }),
      db.subscription.findMany({ where: { status: 'ACTIVE' }, include: { promotion: true } }),
      db.tenant.count(),
      this.terms(db, false),
    ]);
    const count = (planId: string, status: string) => counts.find((c) => c.planId === planId && c.status === status)?._count._all ?? 0;
    const monthlyRevenueMinor = subs
      .filter((s) => !s.cancelAtPeriodEnd)
      .reduce((sum, s) => sum + nextBill(s).perMonthMinor, 0);
    const totals = { ACTIVE: 0, TRIALING: 0, CANCELED: 0 } as Record<string, number>;
    for (const c of counts) totals[c.status] = (totals[c.status] ?? 0) + c._count._all;
    return {
      currency: 'USD',
      stats: {
        active: totals.ACTIVE ?? 0,
        trialing: totals.TRIALING ?? 0,
        canceled: totals.CANCELED ?? 0,
        withoutPlan: Math.max(0, tenants - (totals.ACTIVE ?? 0) - (totals.TRIALING ?? 0)),
        monthlyRevenueMinor,
      },
      plans: plans.map((p) => ({ ...planView(p), subscribers: { active: count(p.id, 'ACTIVE'), trialing: count(p.id, 'TRIALING') } })),
      promotions: promotions.map(promotionView),
      terms: terms.map(termView),
    };
  }

  /** Subscriptions, soonest renewal first, a page at a time (filters: status, plan, business name). */
  async subscriptions(q: { status?: 'TRIALING' | 'ACTIVE' | 'CANCELED'; planId?: string; q?: string; page?: number; pageSize?: number }) {
    const pageSize = q.pageSize ?? 25;
    const page = q.page ?? 1;
    const where: Prisma.SubscriptionWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.planId ? { planId: q.planId } : {}),
      ...(q.q ? { tenant: { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { slug: { contains: q.q.toLowerCase() } }] } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.system.subscription.findMany({
        where,
        include: { plan: true, promotion: true, tenant: { select: { id: true, name: true, slug: true, industry: true, status: true } } },
        orderBy: [{ currentPeriodEnd: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.system.subscription.count({ where }),
    ]);
    return {
      page,
      pageSize,
      total,
      items: rows.map((s) => ({
        business: { id: s.tenant.id, name: s.tenant.name, slug: s.tenant.slug, industry: s.tenant.industry, status: s.tenant.status },
        ...subscriptionView(s),
      })),
    };
  }

  async createPlan(actorId: string, input: PlanCreateInput) {
    return this.prisma.system.$transaction(async (tx) => {
      const p = await tx.subscriptionPlan.create({ data: { ...input, currency: 'USD' } });
      await tx.platformAuditLog.create({ data: { actorId, action: 'plan.created', entity: 'SubscriptionPlan', entityId: p.id, after: planView(p) } });
      return planView(p);
    });
  }

  /** Price changes apply to businesses that choose the plan from now on; current subscribers keep their price. */
  async updatePlan(actorId: string, id: string, input: PlanUpdateInput) {
    return this.prisma.system.$transaction(async (tx) => {
      const before = await tx.subscriptionPlan.findUnique({ where: { id } });
      if (!before) throw Errors.notFound('Plan');
      const p = await tx.subscriptionPlan.update({ where: { id }, data: input });
      await tx.platformAuditLog.create({ data: { actorId, action: 'plan.updated', entity: 'SubscriptionPlan', entityId: id, before: planView(before), after: planView(p) } });
      return planView(p);
    });
  }

  /** Only a plan nobody ever subscribed to can be deleted; otherwise hide it (active: false). */
  async deletePlan(actorId: string, id: string) {
    await this.prisma.system.$transaction(async (tx) => {
      const p = await tx.subscriptionPlan.findUnique({ where: { id }, include: { _count: { select: { subscriptions: true } } } });
      if (!p) throw Errors.notFound('Plan');
      if (p._count.subscriptions > 0) throw Errors.policy('Businesses have used this plan. Hide it instead so they keep their subscription.');
      await tx.subscriptionPlan.delete({ where: { id } });
      await tx.platformAuditLog.create({ data: { actorId, action: 'plan.deleted', entity: 'SubscriptionPlan', entityId: id, before: planView(p) } });
    });
  }

  async createPromotion(actorId: string, input: PromotionCreateInput) {
    return this.prisma.system.$transaction(async (tx) => {
      if (await tx.promotion.findUnique({ where: { code: input.code } })) throw Errors.validation([{ path: 'code', message: 'A promotion with this code already exists' }]);
      await this.assertPlans(tx, input.planIds);
      const p = await tx.promotion.create({ data: input });
      await tx.platformAuditLog.create({ data: { actorId, action: 'promotion.created', entity: 'Promotion', entityId: p.id, after: promotionView(p) } });
      return promotionView(p);
    });
  }

  async updatePromotion(actorId: string, id: string, input: PromotionUpdateInput) {
    return this.prisma.system.$transaction(async (tx) => {
      const before = await tx.promotion.findUnique({ where: { id } });
      if (!before) throw Errors.notFound('Promotion');
      if (input.planIds) await this.assertPlans(tx, input.planIds);
      const startsAt = input.startsAt === undefined ? before.startsAt : input.startsAt && new Date(input.startsAt);
      const endsAt = input.endsAt === undefined ? before.endsAt : input.endsAt && new Date(input.endsAt);
      if (startsAt && endsAt && endsAt <= startsAt) throw Errors.validation([{ path: 'endsAt', message: 'The end must be after the start' }]);
      if (input.maxRedemptions != null && input.maxRedemptions < before.redemptionCount)
        throw Errors.validation([{ path: 'maxRedemptions', message: `Already used ${before.redemptionCount} times` }]);
      const p = await tx.promotion.update({ where: { id }, data: input });
      await tx.platformAuditLog.create({ data: { actorId, action: 'promotion.updated', entity: 'Promotion', entityId: id, before: promotionView(before), after: promotionView(p) } });
      return promotionView(p);
    });
  }

  /** Replace the billing periods on offer (current subscribers keep the period and discount they bought). */
  async setTerms(actorId: string, terms: { months: number; discountPercent: number; active: boolean }[]) {
    return this.prisma.system.$transaction(async (tx) => {
      const before = await tx.billingTerm.findMany({ orderBy: { months: 'asc' } });
      await tx.billingTerm.deleteMany({ where: { months: { notIn: terms.map((t) => t.months) } } });
      for (const t of terms) await tx.billingTerm.upsert({ where: { months: t.months }, create: t, update: t });
      const after = await tx.billingTerm.findMany({ orderBy: { months: 'asc' } });
      await tx.platformAuditLog.create({ data: { actorId, action: 'terms.updated', entity: 'BillingTerm', entityId: 'all', before: { terms: before.map(termView) }, after: { terms: after.map(termView) } } });
      return { terms: after.map(termView) };
    });
  }

  private async assertPlans(tx: Db, ids: readonly string[]) {
    if (!ids.length) return;
    const n = await tx.subscriptionPlan.count({ where: { id: { in: [...ids] } } });
    if (n !== new Set(ids).size) throw Errors.validation([{ path: 'planIds', message: 'Unknown plan' }]);
  }
}

