import { Injectable, Logger } from '@nestjs/common';
import type { Prisma, Promotion, Subscription, SubscriptionPlan } from '@prisma/client';
import {
  addMonth,
  discountFor,
  plansForIndustry,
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

type Db = Prisma.TransactionClient;
const DAY = 86_400_000;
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

function subscriptionView(s: SubWithRelations) {
  const discounted = s.promotion && (s.discountBillsLeft === null || s.discountBillsLeft > 0);
  const discountMinor = discounted ? discountFor(s.priceMinor, s.promotion) : 0;
  return {
    id: s.id,
    status: s.status,
    plan: planView(s.plan),
    priceMinor: s.priceMinor,
    currency: s.currency,
    /** What the next bill comes to (price minus any discount). Nothing else is ever added. */
    nextBillMinor: s.priceMinor - discountMinor,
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
  ) {}

  /* ---------- Public price list ---------- */

  async publicPlans(industry?: string) {
    const plans = await this.prisma.system.subscriptionPlan.findMany({ where: { active: true }, orderBy: plansOrder });
    return { currency: 'USD', plans: plansForIndustry(plans, industry ?? null).map(planView) };
  }

  /* ---------- Business (owner) ---------- */

  async overview(tenantId: string) {
    return this.prisma.tenantTx(tenantId, async (tx) => {
      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { industry: true } });
      const [plans, sub, invoices] = await Promise.all([
        tx.subscriptionPlan.findMany({ where: { active: true }, orderBy: plansOrder }),
        tx.subscription.findUnique({ where: { tenantId }, include: { plan: true, promotion: true } }),
        tx.subscriptionInvoice.findMany({ where: { tenantId }, orderBy: { periodStart: 'desc' }, take: 24 }),
      ]);
      return {
        industry: tenant.industry,
        subscription: sub ? subscriptionView(sub) : null,
        plans: plansForIndustry(plans, tenant.industry).map(planView),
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
  async choose(tenantId: string, actor: Actor, input: ChoosePlanInput, now = new Date()) {
    await this.prisma.tenantTx(tenantId, async (tx) => {
      const plan = await this.choosablePlan(tx, tenantId, input.planId);
      const sub = await tx.subscription.findUnique({ where: { tenantId }, include: { promotion: true } });
      const running = sub && sub.status !== 'CANCELED';

      if (running && sub.planId === plan.id && !input.promoCode) {
        if (!sub.cancelAtPeriodEnd) throw Errors.policy('You are already on this plan');
        await tx.subscription.update({ where: { id: sub.id }, data: { cancelAtPeriodEnd: false } });
        await this.audit.record(tx, tenantId, actor, 'billing.resumed', 'Subscription', sub.id, { cancelAtPeriodEnd: true }, { cancelAtPeriodEnd: false });
        return;
      }

      const promo = input.promoCode ? await this.usablePromotion(tx, input.promoCode, plan.id, sub) : null;
      if (promo) await this.redeem(tx, promo);

      if (running) {
        // Change plan: applies now, new price from the next bill. A discount that doesn't cover the new plan ends.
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
        return;
      }

      // New or returning subscriber. The free trial is only for a business's first subscription.
      const trial = !sub && plan.trialDays > 0;
      const periodEnd = trial ? new Date(now.getTime() + plan.trialDays * DAY) : addMonth(now);
      const data = {
        planId: plan.id,
        status: trial ? ('TRIALING' as const) : ('ACTIVE' as const),
        priceMinor: plan.priceMinor,
        currency: plan.currency,
        promotionId: promo?.id ?? null,
        discountBillsLeft: promo?.durationMonths ?? null,
        trialUsed: true,
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: false,
        canceledAt: null,
      };
      const saved = sub
        ? await tx.subscription.update({ where: { id: sub.id }, data: { ...data, ...(promo ? { usedPromotionIds: { push: promo.id } } : {}) } })
        : await tx.subscription.create({ data: { tenantId, ...data, usedPromotionIds: promo ? [promo.id] : [] } });
      if (!trial) await this.bill(tx, saved, plan.name, now, periodEnd, now);
      await this.audit.record(tx, tenantId, actor, 'billing.subscribed', 'Subscription', saved.id, sub ? { status: sub.status } : undefined, {
        planId: plan.id,
        priceMinor: plan.priceMinor,
        status: saved.status,
        promotion: promo?.code,
      });
    });
    return this.overview(tenantId);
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

  /** One monthly bill: price minus the discount (while it lasts). Recorded as paid (simulated provider). */
  private async bill(tx: Db, sub: Subscription, planName: string, periodStart: Date, periodEnd: Date, now: Date) {
    const promo = sub.promotionId ? await tx.promotion.findUnique({ where: { id: sub.promotionId } }) : null;
    const applies = promo && (sub.discountBillsLeft === null || sub.discountBillsLeft > 0);
    const discountMinor = applies ? discountFor(sub.priceMinor, promo) : 0;
    await tx.subscriptionInvoice.create({
      data: {
        tenantId: sub.tenantId,
        subscriptionId: sub.id,
        planName,
        periodStart,
        periodEnd,
        amountMinor: sub.priceMinor,
        discountMinor,
        totalMinor: sub.priceMinor - discountMinor,
        currency: sub.currency,
        promotionCode: applies ? promo.code : null,
        status: 'PAID',
        paidAt: now,
      },
    });
    if (applies && sub.discountBillsLeft !== null) {
      const left = sub.discountBillsLeft - 1;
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
            const end = addMonth(start);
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
    const [plans, promotions, counts, subs, tenants] = await Promise.all([
      db.subscriptionPlan.findMany({ orderBy: [{ industry: { sort: 'asc', nulls: 'first' } }, ...plansOrder] }),
      db.promotion.findMany({ orderBy: { createdAt: 'desc' } }),
      db.subscription.groupBy({ by: ['planId', 'status'], _count: { _all: true } }),
      db.subscription.findMany({ where: { status: 'ACTIVE' }, include: { promotion: true } }),
      db.tenant.count(),
    ]);
    const count = (planId: string, status: string) => counts.find((c) => c.planId === planId && c.status === status)?._count._all ?? 0;
    const monthlyRevenueMinor = subs
      .filter((s) => !s.cancelAtPeriodEnd)
      .reduce((sum, s) => sum + s.priceMinor - (s.promotion && (s.discountBillsLeft === null || s.discountBillsLeft > 0) ? discountFor(s.priceMinor, s.promotion) : 0), 0);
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
    };
  }

  async subscriptions(q: { status?: 'TRIALING' | 'ACTIVE' | 'CANCELED'; planId?: string }) {
    const rows = await this.prisma.system.subscription.findMany({
      where: { ...(q.status ? { status: q.status } : {}), ...(q.planId ? { planId: q.planId } : {}) },
      include: { plan: true, promotion: true, tenant: { select: { id: true, name: true, slug: true, industry: true, status: true } } },
      orderBy: { currentPeriodEnd: 'asc' },
      take: 500,
    });
    return {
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

  private async assertPlans(tx: Db, ids: readonly string[]) {
    if (!ids.length) return;
    const n = await tx.subscriptionPlan.count({ where: { id: { in: [...ids] } } });
    if (n !== new Set(ids).size) throw Errors.validation([{ path: 'planIds', message: 'Unknown plan' }]);
  }
}

