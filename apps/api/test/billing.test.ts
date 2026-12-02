import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import type { INestApplication } from '@nestjs/common';
import { PLATFORM_ACCESS_LEVELS, addMonth, type PlatformPermission } from '@tanco/shared';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurantTenant } from './helpers/fixtures';
import { BillingService } from '../src/billing/billing.service';

const DAY = 86_400_000;

/** Subscriptions: flat monthly plans (no fees on top), promotions, renewals, and plan management by Tanco staff. */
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

  it('public price list: defaults for every business type; a business type with its own plans sees only those', async () => {
    await defaultPlans();
    await ownerDb.subscriptionPlan.create({ data: { name: 'Hidden', priceMinor: 1, active: false } });
    const all = await http().get('/v1/billing/plans').expect(200);
    expect(all.body.plans.map((p: { name: string; priceMinor: number }) => [p.name, p.priceMinor])).toEqual([['Basic', 2500], ['Core', 5000], ['Pro', 10000]]);
    await ownerDb.subscriptionPlan.create({ data: { name: 'Clinic', industry: 'medical', priceMinor: 7500 } });
    expect((await http().get('/v1/billing/plans?industry=medical').expect(200)).body.plans.map((p: { name: string }) => p.name)).toEqual(['Clinic']);
    expect((await http().get('/v1/billing/plans?industry=restaurant').expect(200)).body.plans).toHaveLength(3);
    await http().get('/v1/billing/plans?industry=nope').expect(400);
  });

  it('owners subscribe (free trial first), managers and hosts cannot; the trial ends in the first flat monthly bill', async () => {
    const { core } = await defaultPlans(14);
    const fx = await createRestaurantTenant();
    const owner = await login(fx.users.OWNER.email);
    await http().get('/v1/admin/billing').set(auth(await login(fx.users.MANAGER.email))).expect(403);
    await http().post('/v1/admin/billing/subscription').set(auth(await login(fx.users.HOST.email))).send({ planId: core.id }).expect(403);

    const empty = await http().get('/v1/admin/billing').set(auth(owner)).expect(200);
    expect(empty.body).toMatchObject({ subscription: null, invoices: [] });
    expect(empty.body.plans).toHaveLength(3);

    const t0 = Date.now();
    const r = await http().post('/v1/admin/billing/subscription').set(auth(owner)).send({ planId: core.id }).expect(200);
    expect(r.body.subscription).toMatchObject({ status: 'TRIALING', priceMinor: 5000, nextBillMinor: 5000, cancelAtPeriodEnd: false, plan: { name: 'Core' } });
    const trialEnd = new Date(r.body.subscription.currentPeriodEnd).getTime();
    expect(trialEnd - t0).toBeGreaterThan(13.9 * DAY);
    expect(await invoices(fx.tenant.id)).toEqual([]);
    await http().post('/v1/admin/billing/subscription').set(auth(owner)).send({ planId: core.id }).expect(422);

    const billing = app.get(BillingService);
    expect(await billing.renewDue(new Date(trialEnd - 1000))).toEqual({ renewed: 0, canceled: 0 });
    expect(await billing.renewDue(new Date(trialEnd + 1000))).toEqual({ renewed: 1, canceled: 0 });
    const [first] = await invoices(fx.tenant.id);
    expect(first).toMatchObject({ planName: 'Core', amountMinor: 5000, discountMinor: 0, totalMinor: 5000, status: 'PAID' });
    const after = await http().get('/v1/admin/billing').set(auth(owner)).expect(200);
    expect(after.body.subscription.status).toBe('ACTIVE');
    expect(after.body.invoices).toHaveLength(1);
    // Running the job again in the same period bills nothing more.
    expect(await billing.renewDue(new Date(trialEnd + 2000))).toEqual({ renewed: 0, canceled: 0 });

    const audit = await asTenant(fx.tenant.id, (tx) => tx.auditLog.findMany({ where: { tenantId: fx.tenant.id, action: { startsWith: 'billing.' } } }));
    expect(audit.map((a) => a.action)).toEqual(['billing.subscribed']);
  });

  it('promotions: percent off for N bills, then the plain price; each code once per business; limits and plans enforced', async () => {
    const { basic, core } = await defaultPlans(0);
    await ownerDb.promotion.create({ data: { code: 'LAUNCH20', kind: 'PERCENT', value: 20, durationMonths: 2 } });
    await ownerDb.promotion.create({ data: { code: 'ONEUSE', kind: 'AMOUNT', value: 1000, maxRedemptions: 1 } });
    await ownerDb.promotion.create({ data: { code: 'COREONLY', kind: 'AMOUNT', value: 500, planIds: [core.id] } });
    await ownerDb.promotion.create({ data: { code: 'OLD', kind: 'AMOUNT', value: 500, endsAt: new Date(Date.now() - DAY) } });
    const a = await createRestaurantTenant();
    const b = await createRestaurantTenant();
    const ownerA = await login(a.users.OWNER.email);
    const ownerB = await login(b.users.OWNER.email);

    const preview = await http().post('/v1/admin/billing/promo-preview').set(auth(ownerA)).send({ code: 'launch20', planId: core.id }).expect(200);
    expect(preview.body).toMatchObject({ code: 'LAUNCH20', priceMinor: 5000, discountMinor: 1000, totalMinor: 4000, durationMonths: 2 });
    const bad = async (code: string, planId: string, message: string) => {
      const r = await http().post('/v1/admin/billing/promo-preview').set(auth(ownerA)).send({ code, planId }).expect(400);
      expect(r.body.error.details.issues[0]).toMatchObject({ path: 'code', message });
    };
    await bad('NOPE', core.id, 'This code is not valid');
    await bad('OLD', core.id, 'This code has expired');
    await bad('COREONLY', basic.id, 'This code does not apply to this plan');

    const sub = await http().post('/v1/admin/billing/subscription').set(auth(ownerA)).send({ planId: core.id, promoCode: 'launch20' }).expect(200);
    expect(sub.body.subscription).toMatchObject({ status: 'ACTIVE', priceMinor: 5000, nextBillMinor: 4000, promotion: { code: 'LAUNCH20', billsLeft: 1 } });
    const billing = app.get(BillingService);
    const s = await subscriptionOf(a.tenant.id);
    await billing.renewDue(new Date(s.currentPeriodEnd.getTime() + 1000));
    await billing.renewDue(new Date(addMonth(s.currentPeriodEnd).getTime() + 1000));
    expect((await invoices(a.tenant.id)).map((i) => [i.amountMinor, i.discountMinor, i.totalMinor, i.promotionCode])).toEqual([
      [5000, 1000, 4000, 'LAUNCH20'],
      [5000, 1000, 4000, 'LAUNCH20'],
      [5000, 0, 5000, null],
    ]);
    // The same business can't use a code twice.
    const again = await http().post('/v1/admin/billing/promo').set(auth(ownerA)).send({ code: 'LAUNCH20' }).expect(400);
    expect(again.body.error.details.issues[0].message).toBe('You have already used this code');

    // A one-use code: the first business gets it, the next one is told it's used up.
    await http().post('/v1/admin/billing/subscription').set(auth(ownerB)).send({ planId: basic.id, promoCode: 'ONEUSE' }).expect(200);
    expect((await invoices(b.tenant.id))[0]).toMatchObject({ amountMinor: 2500, discountMinor: 1000, totalMinor: 1500 });
    const used = await http().post('/v1/admin/billing/promo').set(auth(ownerA)).send({ code: 'ONEUSE' }).expect(400);
    expect(used.body.error.details.issues[0].message).toBe('This code has been fully used');
    expect((await ownerDb.promotion.findUniqueOrThrow({ where: { code: 'ONEUSE' } })).redemptionCount).toBe(1);
  });

  it('changing plan applies now without a charge; cancelling stops renewal at the end of the paid month; resuming undoes it', async () => {
    const { basic, pro } = await defaultPlans(0);
    const fx = await createRestaurantTenant();
    const owner = await login(fx.users.OWNER.email);
    await http().post('/v1/admin/billing/subscription').set(auth(owner)).send({ planId: basic.id }).expect(200);
    const up = await http().post('/v1/admin/billing/subscription').set(auth(owner)).send({ planId: pro.id }).expect(200);
    expect(up.body.subscription).toMatchObject({ plan: { name: 'Pro' }, priceMinor: 10000, status: 'ACTIVE' });
    expect(await invoices(fx.tenant.id)).toHaveLength(1);

    const c = await http().post('/v1/admin/billing/cancel').set(auth(owner)).expect(200);
    expect(c.body.subscription.cancelAtPeriodEnd).toBe(true);
    await http().post('/v1/admin/billing/resume').set(auth(owner)).expect(200);
    await http().post('/v1/admin/billing/cancel').set(auth(owner)).expect(200);
    const s = await subscriptionOf(fx.tenant.id);
    expect(await app.get(BillingService).renewDue(new Date(s.currentPeriodEnd.getTime() + 1000))).toEqual({ renewed: 0, canceled: 1 });
    const ended = await http().get('/v1/admin/billing').set(auth(owner)).expect(200);
    expect(ended.body.subscription).toMatchObject({ status: 'CANCELED' });
    expect(ended.body.invoices).toHaveLength(1);
    await http().post('/v1/admin/billing/cancel').set(auth(owner)).expect(422);

    // Coming back starts a new paid month (no second free trial).
    await ownerDb.subscriptionPlan.update({ where: { id: basic.id }, data: { trialDays: 30 } });
    const back = await http().post('/v1/admin/billing/subscription').set(auth(owner)).send({ planId: basic.id }).expect(200);
    expect(back.body.subscription).toMatchObject({ status: 'ACTIVE', priceMinor: 2500 });
    expect(await invoices(fx.tenant.id)).toHaveLength(2);
  });

  it('Tanco staff with billing.manage set prices and promotions; subscribers keep their price; every change is logged', async () => {
    const { core } = await defaultPlans(0);
    const fx = await createRestaurantTenant();
    await http().post('/v1/admin/billing/subscription').set(auth(await login(fx.users.OWNER.email))).send({ planId: core.id }).expect(200);

    const support = await staff(PLATFORM_ACCESS_LEVELS.support);
    await http().get('/v1/platform/billing').set(auth(support)).expect(403);
    await http().post('/v1/platform/billing/plans').set(auth(support)).send({ name: 'X', priceMinor: 100 }).expect(403);

    const admin = await staff(PLATFORM_ACCESS_LEVELS.admin);
    const o = await http().get('/v1/platform/billing').set(auth(admin)).expect(200);
    expect(o.body.stats).toMatchObject({ active: 1, trialing: 0, withoutPlan: 0, monthlyRevenueMinor: 5000 });
    expect(o.body.plans.find((p: { id: string }) => p.id === core.id).subscribers).toEqual({ active: 1, trialing: 0 });

    await http().patch(`/v1/platform/billing/plans/${core.id}`).set(auth(admin)).send({ priceMinor: 6000 }).expect(200);
    expect((await subscriptionOf(fx.tenant.id)).priceMinor).toBe(5000);
    expect((await http().get('/v1/billing/plans').expect(200)).body.plans.find((p: { id: string }) => p.id === core.id).priceMinor).toBe(6000);

    const salon = await http().post('/v1/platform/billing/plans').set(auth(admin)).send({ name: 'Salon Starter', industry: 'salon', priceMinor: 1900, features: ['Online booking'], includes: ['sms_reminders', 'booking_page', 'booking_page'] }).expect(201);
    expect(salon.body).toMatchObject({ industry: 'salon', priceMinor: 1900, active: true, trialDays: 0, includes: ['booking_page', 'sms_reminders'] });
    await http().post('/v1/platform/billing/plans').set(auth(admin)).send({ name: 'Bad', priceMinor: 100, includes: ['free_lunch'] }).expect(400);
    expect((await http().get('/v1/billing/plans?industry=salon').expect(200)).body.plans.map((p: { name: string }) => p.name)).toEqual(['Salon Starter']);
    await http().delete(`/v1/platform/billing/plans/${core.id}`).set(auth(admin)).expect(422);
    await http().delete(`/v1/platform/billing/plans/${salon.body.id}`).set(auth(admin)).expect(204);

    const promo = await http().post('/v1/platform/billing/promotions').set(auth(admin)).send({ code: 'spring-24', kind: 'PERCENT', value: 25, durationMonths: 3, planIds: [core.id] }).expect(201);
    expect(promo.body).toMatchObject({ code: 'SPRING-24', redemptionCount: 0, active: true });
    await http().post('/v1/platform/billing/promotions').set(auth(admin)).send({ code: 'SPRING-24', kind: 'AMOUNT', value: 100 }).expect(400);
    await http().post('/v1/platform/billing/promotions').set(auth(admin)).send({ code: 'TOOMUCH', kind: 'PERCENT', value: 150 }).expect(400);
    await http().patch(`/v1/platform/billing/promotions/${promo.body.id}`).set(auth(admin)).send({ active: false }).expect(200);

    const subs = await http().get('/v1/platform/billing/subscriptions').set(auth(admin)).expect(200);
    expect(subs.body.items).toEqual([expect.objectContaining({ business: expect.objectContaining({ id: fx.tenant.id }), status: 'ACTIVE', priceMinor: 5000 })]);

    const log = await ownerDb.platformAuditLog.findMany({ orderBy: { at: 'asc' } });
    expect(log.map((l) => l.action)).toEqual(['plan.updated', 'plan.created', 'plan.deleted', 'promotion.created', 'promotion.updated']);
  });

  it('a plan picked on the pricing page starts at signup; a plan not offered to the business type is skipped', async () => {
    const { core } = await defaultPlans(14);
    const signup = (over: Record<string, unknown>) =>
      http().post('/v1/auth/signup').send({ businessName: 'Plan Picker', industry: 'salon', timeZone: 'America/New_York', currency: 'USD', ownerName: 'Pat Owner', email: `pat${Math.random().toString(36).slice(2, 7)}@biz.test`, password: 'correct-horse-battery', ...over });
    const a = await signup({ planId: core.id }).expect(201);
    const tenantA = a.body.memberships[0].tenantId as string;
    expect(await subscriptionOf(tenantA)).toMatchObject({ planId: core.id, status: 'TRIALING', priceMinor: 5000 });

    await ownerDb.subscriptionPlan.create({ data: { name: 'Clinic', industry: 'medical', priceMinor: 7500 } });
    const b = await signup({ industry: 'medical', planId: core.id }).expect(201);
    const tenantB = b.body.memberships[0].tenantId as string;
    expect(await asTenant(tenantB, (tx) => tx.subscription.findUnique({ where: { tenantId: tenantB } }))).toBeNull();
  });

  it('one business never sees another\'s plan or bills', async () => {
    const { basic } = await defaultPlans(0);
    const a = await createRestaurantTenant();
    const b = await createRestaurantTenant();
    await http().post('/v1/admin/billing/subscription').set(auth(await login(a.users.OWNER.email))).send({ planId: basic.id }).expect(200);
    const seen = await http().get('/v1/admin/billing').set(auth(await login(b.users.OWNER.email))).expect(200);
    expect(seen.body).toMatchObject({ subscription: null, invoices: [] });
  });
});
