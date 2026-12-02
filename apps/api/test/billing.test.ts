import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import type { INestApplication } from '@nestjs/common';
import { PLATFORM_ACCESS_LEVELS, addMonth, type PlatformPermission } from '@tanco/shared';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurantTenant } from './helpers/fixtures';
import { SimulatedPaymentProvider } from '../src/integrations/payment/simulated-payment.provider';
import { BillingService } from '../src/billing/billing.service';

const DAY = 86_400_000;

/** Subscriptions: paid checkout for a plan and billing period (no fees on top), promotions, renewals, plan management. */
describe('billing', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  beforeAll(async () => (app = await bootApp()));
  afterAll(async () => {
    await app.close();
    await ownerDb.$disconnect();
  });
  beforeEach(resetDb);

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const login = async (email: string) => (await http().post('/v1/auth/login').send({ email, password: 'password123' }).expect(200)).body.accessToken as string;
  async function staff(permissions: readonly PlatformPermission[]) {
    const email = `staff-${Math.random().toString(36).slice(2, 7)}@tanco.test`;
    await ownerDb.user.create({ data: { email, name: 'Staff', passwordHash: await bcrypt.hash('password123', 4), isPlatformAdmin: true, mfaEnabled: true, platformPermissions: [...permissions] } });
    const r = await http().post('/v1/auth/login').send({ email, password: 'password123' }).expect(200);
    const msg = await ownerDb.simMessage.findFirstOrThrow({ where: { to: email, subject: { contains: 'code' } }, orderBy: { createdAt: 'desc' } });
    const code = /\b(\d{6})\b/.exec(`${msg.subject} ${msg.body}`)![1]!;
    return (await http().post('/v1/auth/mfa/verify').send({ challengeId: r.body.challengeId, code }).expect(200)).body.accessToken as string;
  }
  async function defaultPlans(trialDays = 0) {
    const mk = (id: string, name: string, priceMinor: number, sortOrder: number) =>
      ownerDb.subscriptionPlan.create({ data: { id, name, priceMinor, sortOrder, trialDays, features: [`${name} features`] } });
    return { basic: await mk('plan_basic', 'Basic', 2500, 0), core: await mk('plan_core', 'Core', 5000, 1), pro: await mk('plan_pro', 'Pro', 10000, 2) };
  }
  type OwnerTx = Parameters<Parameters<typeof ownerDb.$transaction>[0]>[0];
  const asTenant = <T>(rid: string, fn: (tx: OwnerTx) => Promise<T>) =>
    ownerDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${rid}, true)`;
      return fn(tx);
    });
  const invoices = (tenantId: string) => asTenant(tenantId, (tx) => tx.subscriptionInvoice.findMany({ where: { tenantId }, orderBy: { periodStart: 'asc' } }));
  const subscriptionOf = (tenantId: string) => asTenant(tenantId, (tx) => tx.subscription.findUniqueOrThrow({ where: { tenantId } }));
  async function terms() {
    await ownerDb.billingTerm.createMany({ data: [{ months: 1, discountPercent: 0 }, { months: 3, discountPercent: 5 }, { months: 6, discountPercent: 10 }, { months: 12, discountPercent: 15 }, { months: 24, discountPercent: 20, active: false }] });
  }
  /** Start a checkout, then pay on the simulated hosted page (signed webhook, like the real provider). */
  async function pay(token: string, body: Record<string, unknown>) {
    const c = await http().post('/v1/admin/billing/checkout').set(auth(token)).send(body).expect(201);
    if (c.body.status === 'PAID') return c.body;
    const session = String(c.body.checkoutUrl).split('/').pop()!;
    await http().post(`/v1/dev/sim/checkout/${session}/pay`).expect(200);
    return (await http().get(`/v1/admin/billing/checkouts/${c.body.id}`).set(auth(token)).expect(200)).body;
  }

  it('public price list: plans for the business type plus the billing periods on offer', async () => {
    await defaultPlans();
    await terms();
    await ownerDb.subscriptionPlan.create({ data: { name: 'Hidden', priceMinor: 1, active: false } });
    const all = await http().get('/v1/billing/plans').expect(200);
    expect(all.body.plans.map((p: { name: string; priceMinor: number }) => [p.name, p.priceMinor])).toEqual([['Basic', 2500], ['Core', 5000], ['Pro', 10000]]);
    expect(all.body.terms).toEqual([
      { months: 1, discountPercent: 0, active: true },
      { months: 3, discountPercent: 5, active: true },
      { months: 6, discountPercent: 10, active: true },
      { months: 12, discountPercent: 15, active: true },
    ]);
    await ownerDb.subscriptionPlan.create({ data: { name: 'Clinic', industry: 'medical', priceMinor: 7500 } });
    expect((await http().get('/v1/billing/plans?industry=medical').expect(200)).body.plans.map((p: { name: string }) => p.name)).toEqual(['Clinic']);
    expect((await http().get('/v1/billing/plans?industry=restaurant').expect(200)).body.plans).toHaveLength(3);
    await http().get('/v1/billing/plans?industry=nope').expect(400);
  });

  it('owners pay for a plan and period through checkout; the plan starts only on the signed webhook', async () => {
    const { core } = await defaultPlans(14);
    await terms();
    const fx = await createRestaurantTenant();
    const owner = await login(fx.users.OWNER.email);
    await http().get('/v1/admin/billing').set(auth(await login(fx.users.MANAGER.email))).expect(403);
    await http().post('/v1/admin/billing/checkout').set(auth(await login(fx.users.HOST.email))).send({ planId: core.id, months: 1 }).expect(403);

    // Quote: 12 months of $50 = $600, 15% off = $510; the 14 free days come on top of a first subscription.
    const q = await http().post('/v1/admin/billing/quote').set(auth(owner)).send({ planId: core.id, months: 12 }).expect(200);
    expect(q.body).toMatchObject({ months: 12, subtotalMinor: 60000, termDiscountMinor: 9000, promoDiscountMinor: 0, totalMinor: 51000, perMonthMinor: 4250, bonusDays: 14 });
    await http().post('/v1/admin/billing/quote').set(auth(owner)).send({ planId: core.id, months: 24 }).expect(400); // not offered
    await http().post('/v1/admin/billing/quote').set(auth(owner)).send({ planId: core.id, months: 2 }).expect(400);
    // Starting a plan without paying is refused.
    await http().post('/v1/admin/billing/subscription').set(auth(owner)).send({ planId: core.id }).expect(422);

    const c = await http().post('/v1/admin/billing/checkout').set(auth(owner)).send({ planId: core.id, months: 12, returnTo: 'setup', totalMinor: 1 }).expect(201);
    expect(c.body).toMatchObject({ status: 'OPEN', totalMinor: 51000, months: 12 });
    expect(c.body.checkoutUrl).toMatch(/\/sim\/checkout\/cs_sim_/);
    // The same request reuses the open payment instead of starting another.
    const again = await http().post('/v1/admin/billing/checkout').set(auth(owner)).send({ planId: core.id, months: 12, returnTo: 'setup' }).expect(201);
    expect(again.body.id).toBe(c.body.id);
    const session = String(c.body.checkoutUrl).split('/').pop()!;
    const sim = await http().get(`/v1/dev/sim/checkout/${session}`).expect(200);
    expect(sim.body).toMatchObject({ amount_minor: 51000, currency: 'USD', success_url: `http://localhost:3000/dashboard/setup?checkout=${c.body.id}` });

    // Coming back to the success page grants nothing: still no plan.
    expect((await http().get('/v1/admin/billing').set(auth(owner)).expect(200)).body.subscription).toBeNull();
    // A webhook with the wrong amount is refused and the plan does not start.
    const forged = JSON.stringify({ id: 'evt_forged', type: 'checkout.session.completed', sessionId: session, amountMinor: 100 });
    await http().post('/v1/webhooks/payments/simulated').set('tanco-signature', 'unsigned').set('content-type', 'application/json').send(forged).expect(400);

    const t0 = Date.now();
    await http().post(`/v1/dev/sim/checkout/${session}/pay`).expect(200);
    expect((await http().get(`/v1/admin/billing/checkouts/${c.body.id}`).set(auth(owner)).expect(200)).body).toMatchObject({ status: 'PAID', checkoutUrl: null });
    const o = await http().get('/v1/admin/billing').set(auth(owner)).expect(200);
    expect(o.body.subscription).toMatchObject({ status: 'ACTIVE', priceMinor: 5000, termMonths: 12, termDiscountPercent: 15, nextBillMinor: 51000, plan: { name: 'Core' } });
    const end = new Date(o.body.subscription.currentPeriodEnd).getTime();
    expect(end).toBeGreaterThan(addMonth(new Date(t0), 12).getTime() + 13.9 * DAY); // 12 months + 14 free days
    expect(await invoices(fx.tenant.id)).toEqual([expect.objectContaining({ planName: 'Core', amountMinor: 60000, discountMinor: 9000, totalMinor: 51000, status: 'PAID' })]);

    // A repeated webhook (same event) changes nothing.
    const evt = JSON.stringify({ id: 'evt_dup', type: 'checkout.session.completed', sessionId: session, amountMinor: 51000 });
    const sig = { 'tanco-signature': SimulatedPaymentProvider.sign(evt), 'content-type': 'application/json' };
    await http().post('/v1/webhooks/payments/simulated').set(sig).send(evt).expect(200);
    await http().post('/v1/webhooks/payments/simulated').set(sig).send(evt).expect(200);
    expect(await invoices(fx.tenant.id)).toHaveLength(1);
    expect((await subscriptionOf(fx.tenant.id)).currentPeriodEnd.getTime()).toBe(end);

    // Renewal at the end bills the same period again (12 months, 15% off), no free days.
    const billing = app.get(BillingService);
    expect(await billing.renewDue(new Date(end + 1000))).toEqual({ renewed: 1, canceled: 0 });
    expect((await invoices(fx.tenant.id))[1]).toMatchObject({ amountMinor: 60000, discountMinor: 9000, totalMinor: 51000 });
    const audit = await asTenant(fx.tenant.id, (tx) => tx.auditLog.findMany({ where: { tenantId: fx.tenant.id, action: { startsWith: 'billing.' } }, orderBy: { at: 'asc' } }));
    expect(audit.map((a) => a.action)).toEqual(['billing.checkout_started', 'billing.subscribed']);
  });

  it('a paid amount that differs from the checkout is refused; declined and expired payments start nothing', async () => {
    const { basic } = await defaultPlans(0);
    await terms();
    const fx = await createRestaurantTenant();
    const owner = await login(fx.users.OWNER.email);
    const c = await http().post('/v1/admin/billing/checkout').set(auth(owner)).send({ planId: basic.id, months: 1 }).expect(201);
    const session = String(c.body.checkoutUrl).split('/').pop()!;
    const evt = JSON.stringify({ id: 'evt_short', type: 'checkout.session.completed', sessionId: session, amountMinor: 100 });
    await http().post('/v1/webhooks/payments/simulated').set({ 'tanco-signature': SimulatedPaymentProvider.sign(evt), 'content-type': 'application/json' }).send(evt).expect(200);
    expect((await http().get(`/v1/admin/billing/checkouts/${c.body.id}`).set(auth(owner)).expect(200)).body.status).toBe('FAILED');
    expect((await http().get('/v1/admin/billing').set(auth(owner)).expect(200)).body.subscription).toBeNull();

    const d = await http().post('/v1/admin/billing/checkout').set(auth(owner)).send({ planId: basic.id, months: 3 }).expect(201);
    await http().post(`/v1/dev/sim/checkout/${String(d.body.checkoutUrl).split('/').pop()}/decline`).expect(200);
    expect((await http().get(`/v1/admin/billing/checkouts/${d.body.id}`).set(auth(owner)).expect(200)).body.status).toBe('FAILED');
    expect((await http().get('/v1/admin/billing').set(auth(owner)).expect(200)).body.subscription).toBeNull();
    await http().get('/v1/admin/billing/checkouts/nope').set(auth(owner)).expect(404);
  });

  it('promotions: discount months spread over periods; each code once per business; limits and plans enforced', async () => {
    const { basic, core } = await defaultPlans(0);
    await terms();
    await ownerDb.promotion.create({ data: { code: 'LAUNCH20', kind: 'PERCENT', value: 20, durationMonths: 2 } });
    await ownerDb.promotion.create({ data: { code: 'ONEUSE', kind: 'AMOUNT', value: 1000, maxRedemptions: 1 } });
    await ownerDb.promotion.create({ data: { code: 'COREONLY', kind: 'AMOUNT', value: 500, planIds: [core.id] } });
    await ownerDb.promotion.create({ data: { code: 'OLD', kind: 'AMOUNT', value: 500, endsAt: new Date(Date.now() - DAY) } });
    const a = await createRestaurantTenant();
    const b = await createRestaurantTenant();
    const ownerA = await login(a.users.OWNER.email);
    const ownerB = await login(b.users.OWNER.email);

    const quote = await http().post('/v1/admin/billing/quote').set(auth(ownerA)).send({ planId: core.id, months: 3, promoCode: 'launch20' }).expect(200);
    // 3 × $50 = $150; 5% period discount = $7.50; 20% off $47.50 for 2 months = $19.00; total $123.50.
    expect(quote.body).toMatchObject({ subtotalMinor: 15000, termDiscountMinor: 750, promoDiscountMinor: 1900, promoMonths: 2, totalMinor: 12350, promotion: { code: 'LAUNCH20' } });
    const bad = async (code: string, planId: string, message: string) => {
      const r = await http().post('/v1/admin/billing/quote').set(auth(ownerA)).send({ promoCode: code, planId, months: 1 }).expect(400);
      expect(r.body.error.details.issues[0]).toMatchObject({ path: 'code', message });
    };
    await bad('NOPE1', core.id, 'This code is not valid');
    await bad('OLD', core.id, 'This code has expired');
    await bad('COREONLY', basic.id, 'This code does not apply to this plan');
    expect((await http().post('/v1/admin/billing/promo-preview').set(auth(ownerA)).send({ code: 'LAUNCH20', planId: core.id }).expect(200)).body).toMatchObject({ discountMinor: 1000 });

    // Paid monthly: the 2 discounted months are used up over the first two bills.
    await pay(ownerA, { planId: core.id, months: 1, promoCode: 'LAUNCH20' });
    const s = await subscriptionOf(a.tenant.id);
    expect(s).toMatchObject({ discountBillsLeft: 1 });
    const billing = app.get(BillingService);
    await billing.renewDue(new Date(s.currentPeriodEnd.getTime() + 1000));
    await billing.renewDue(new Date(addMonth(s.currentPeriodEnd).getTime() + 1000));
    expect((await invoices(a.tenant.id)).map((i) => [i.amountMinor, i.discountMinor, i.totalMinor, i.promotionCode])).toEqual([
      [5000, 1000, 4000, 'LAUNCH20'],
      [5000, 1000, 4000, 'LAUNCH20'],
      [5000, 0, 5000, null],
    ]);
    const again = await http().post('/v1/admin/billing/promo').set(auth(ownerA)).send({ code: 'LAUNCH20' }).expect(400);
    expect(again.body.error.details.issues[0].message).toBe('You have already used this code');

    await pay(ownerB, { planId: basic.id, months: 1, promoCode: 'ONEUSE' });
    expect((await invoices(b.tenant.id))[0]).toMatchObject({ amountMinor: 2500, discountMinor: 1000, totalMinor: 1500 });
    const used = await http().post('/v1/admin/billing/promo').set(auth(ownerA)).send({ code: 'ONEUSE' }).expect(400);
    expect(used.body.error.details.issues[0].message).toBe('This code has been fully used');
    expect((await ownerDb.promotion.findUniqueOrThrow({ where: { code: 'ONEUSE' } })).redemptionCount).toBe(1);
  });

  it('a 100% code needs no payment; switching plan is free and applies at the next renewal; cancel and resume', async () => {
    const { basic, pro } = await defaultPlans(0);
    await terms();
    await ownerDb.promotion.create({ data: { code: 'FREEMONTH', kind: 'PERCENT', value: 100, durationMonths: 1 } });
    const fx = await createRestaurantTenant();
    const owner = await login(fx.users.OWNER.email);
    const free = await http().post('/v1/admin/billing/checkout').set(auth(owner)).send({ planId: basic.id, months: 1, promoCode: 'FREEMONTH' }).expect(201);
    expect(free.body).toMatchObject({ status: 'PAID', totalMinor: 0 });
    expect(await invoices(fx.tenant.id)).toEqual([expect.objectContaining({ totalMinor: 0, discountMinor: 2500 })]);

    // A different plan while one is running: switch (no payment), not a second checkout.
    await http().post('/v1/admin/billing/checkout').set(auth(owner)).send({ planId: pro.id, months: 1 }).expect(422);
    const up = await http().post('/v1/admin/billing/subscription').set(auth(owner)).send({ planId: pro.id }).expect(200);
    expect(up.body.subscription).toMatchObject({ plan: { name: 'Pro' }, priceMinor: 10000, nextBillMinor: 10000 });
    expect(await invoices(fx.tenant.id)).toHaveLength(1);

    await http().post('/v1/admin/billing/cancel').set(auth(owner)).expect(200);
    await http().post('/v1/admin/billing/resume').set(auth(owner)).expect(200);
    await http().post('/v1/admin/billing/cancel').set(auth(owner)).expect(200);
    const s = await subscriptionOf(fx.tenant.id);
    expect(await app.get(BillingService).renewDue(new Date(s.currentPeriodEnd.getTime() + 1000))).toEqual({ renewed: 0, canceled: 1 });
    const ended = await http().get('/v1/admin/billing').set(auth(owner)).expect(200);
    expect(ended.body).toMatchObject({ subscription: { status: 'CANCELED' }, firstSubscription: false });
    await http().post('/v1/admin/billing/cancel').set(auth(owner)).expect(422);

    // Coming back is a new paid period, without free days.
    await ownerDb.subscriptionPlan.update({ where: { id: basic.id }, data: { trialDays: 30 } });
    expect((await http().post('/v1/admin/billing/quote').set(auth(owner)).send({ planId: basic.id, months: 3 }).expect(200)).body).toMatchObject({ bonusDays: 0, totalMinor: 7125 });
    await pay(owner, { planId: basic.id, months: 3 });
    expect((await subscriptionOf(fx.tenant.id))).toMatchObject({ status: 'ACTIVE', termMonths: 3, priceMinor: 2500 });
  });

  it('Tanco staff with billing.manage set prices, periods and promotions; subscribers keep their price; changes are logged', async () => {
    const { core } = await defaultPlans(0);
    await terms();
    const fx = await createRestaurantTenant();
    await pay(await login(fx.users.OWNER.email), { planId: core.id, months: 12 });

    const support = await staff(PLATFORM_ACCESS_LEVELS.support);
    await http().get('/v1/platform/billing').set(auth(support)).expect(403);
    await http().put('/v1/platform/billing/terms').set(auth(support)).send({ terms: [{ months: 1, discountPercent: 0, active: true }] }).expect(403);

    const admin = await staff(PLATFORM_ACCESS_LEVELS.admin);
    const o = await http().get('/v1/platform/billing').set(auth(admin)).expect(200);
    // $510 for 12 months = $42.50 a month.
    expect(o.body.stats).toMatchObject({ active: 1, trialing: 0, withoutPlan: 0, monthlyRevenueMinor: 4250 });
    expect(o.body.terms).toHaveLength(5);

    await http().patch(`/v1/platform/billing/plans/${core.id}`).set(auth(admin)).send({ priceMinor: 6000 }).expect(200);
    expect((await subscriptionOf(fx.tenant.id)).priceMinor).toBe(5000);

    const salon = await http().post('/v1/platform/billing/plans').set(auth(admin)).send({ name: 'Salon Starter', industry: 'salon', priceMinor: 1900, features: ['Online booking'], includes: ['sms_reminders', 'booking_page', 'booking_page'] }).expect(201);
    expect(salon.body).toMatchObject({ industry: 'salon', priceMinor: 1900, includes: ['booking_page', 'sms_reminders'] });
    await http().post('/v1/platform/billing/plans').set(auth(admin)).send({ name: 'Bad', priceMinor: 100, includes: ['free_lunch'] }).expect(400);
    await http().delete(`/v1/platform/billing/plans/${core.id}`).set(auth(admin)).expect(422);
    await http().delete(`/v1/platform/billing/plans/${salon.body.id}`).set(auth(admin)).expect(204);

    const terms2 = await http().put('/v1/platform/billing/terms').set(auth(admin)).send({ terms: [{ months: 12, discountPercent: 20, active: true }, { months: 1, discountPercent: 0, active: true }] }).expect(200);
    expect(terms2.body.terms).toEqual([{ months: 1, discountPercent: 0, active: true }, { months: 12, discountPercent: 20, active: true }]);
    await http().put('/v1/platform/billing/terms').set(auth(admin)).send({ terms: [{ months: 1, discountPercent: 0, active: false }] }).expect(400);
    await http().put('/v1/platform/billing/terms').set(auth(admin)).send({ terms: [{ months: 1, discountPercent: 60, active: true }] }).expect(400);
    // The subscriber keeps the 15% they bought.
    expect((await subscriptionOf(fx.tenant.id)).termDiscountPercent).toBe(15);

    const promo = await http().post('/v1/platform/billing/promotions').set(auth(admin)).send({ code: 'spring-24', kind: 'PERCENT', value: 25, durationMonths: 3, planIds: [core.id] }).expect(201);
    expect(promo.body).toMatchObject({ code: 'SPRING-24', redemptionCount: 0, active: true });
    await http().post('/v1/platform/billing/promotions').set(auth(admin)).send({ code: 'SPRING-24', kind: 'AMOUNT', value: 100 }).expect(400);
    await http().patch(`/v1/platform/billing/promotions/${promo.body.id}`).set(auth(admin)).send({ active: false }).expect(200);

    const log = await ownerDb.platformAuditLog.findMany({ orderBy: { at: 'asc' } });
    expect(log.map((l) => l.action)).toEqual(['plan.updated', 'plan.created', 'plan.deleted', 'terms.updated', 'promotion.created', 'promotion.updated']);
  });

  it('one business never sees another\'s plan, bills or payments', async () => {
    const { basic } = await defaultPlans(0);
    await terms();
    const a = await createRestaurantTenant();
    const b = await createRestaurantTenant();
    const paid = await pay(await login(a.users.OWNER.email), { planId: basic.id, months: 1 });
    const ownerB = await login(b.users.OWNER.email);
    expect((await http().get('/v1/admin/billing').set(auth(ownerB)).expect(200)).body).toMatchObject({ subscription: null, invoices: [] });
    await http().get(`/v1/admin/billing/checkouts/${paid.id}`).set(auth(ownerB)).expect(404);
  });
});
