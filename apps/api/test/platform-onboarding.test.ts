import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { DateTime } from 'luxon';
import { INDUSTRIES, INDUSTRY_TEMPLATES, TEMPLATE_SESSION_DAYS, type Industry } from '@tanco/shared';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurantTenant, givePlan } from './helpers/fixtures';

type OwnerTx = Parameters<Parameters<typeof ownerDb.$transaction>[0]>[0];
const asTenant = <T>(rid: string, fn: (tx: OwnerTx) => Promise<T>) =>
  ownerDb.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${rid}, true)`;
    return fn(tx);
  });

describe('platform: onboarding (signup, industry templates, go-live)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  let n = 0;
  const signup = (over: Record<string, unknown> = {}) =>
    http()
      .post('/v1/auth/signup')
      .send({ businessName: 'Luxe Hair Studio', industry: 'salon', timeZone: 'America/New_York', currency: 'USD', ownerName: 'Lena Owner', email: `owner${++n}@biz.test`, password: 'correct-horse-battery', ...over });

  beforeAll(async () => (app = await bootApp()));
  afterAll(async () => {
    await app.close();
    await ownerDb.$disconnect();
  });
  beforeEach(async () => {
    await resetDb();
  });

  describe('POST /v1/auth/signup', () => {
    it('creates a DRAFT tenant with the owner and returns a session like login', async () => {
      const r = await signup({ currency: 'EUR', timeZone: 'Europe/Berlin' }).expect(201);
      expect(r.body).toMatchObject({ accessToken: expect.stringMatching(/^ey/), user: { email: `owner${n}@biz.test`, name: 'Lena Owner' }, mustChangePassword: false });
      expect(r.body.memberships).toEqual([{ tenantId: expect.any(String), tenantName: 'Luxe Hair Studio', slug: 'luxe-hair-studio', role: 'OWNER' }]);
      const rid = r.body.memberships[0].tenantId;
      const tenant = await ownerDb.tenant.findUniqueOrThrow({ where: { id: rid } });
      expect(tenant).toMatchObject({ status: 'DRAFT', industry: 'salon', timeZone: 'Europe/Berlin', slug: 'luxe-hair-studio' });
      expect(tenant.publicKey).toMatch(/^pk_/);
      const rules = await asTenant(rid, (tx) => tx.bookingRules.findUniqueOrThrow({ where: { tenantId: rid } }));
      expect(rules.currency).toBe('EUR');
      // Owner MFA is on for later sign-ins; the password is stored hashed.
      const user = await ownerDb.user.findUniqueOrThrow({ where: { email: `owner${n}@biz.test` } });
      expect(user.mfaEnabled).toBe(true);
      expect(user.passwordHash).not.toContain('correct-horse');
      const audit = await asTenant(rid, (tx) => tx.auditLog.findMany({ where: { action: 'tenant.signed_up' } }));
      expect(audit).toHaveLength(1);

      const view = await http().get('/v1/admin/tenant').set(auth(r.body.accessToken)).expect(200);
      expect(view.body).toMatchObject({ status: 'DRAFT', industry: 'salon', setup: { hasServices: false, hasResources: false, hasBookableService: false } });
    });

    it('gives a unique slug when the name is taken, and validates input', async () => {
      await signup().expect(201);
      const b = await signup().expect(201);
      expect(b.body.memberships[0].slug).toBe('luxe-hair-studio-2');
      expect((await signup({ password: 'short' }).expect(400)).body.error.code).toBe('VALIDATION_ERROR');
      // Password policy (NIST SP 800-63B-4): blocklisted and personal passwords are refused with a field error.
      const common = (await signup({ password: 'password1234567' }).expect(400)).body.error.details.issues;
      expect(common[0]).toMatchObject({ path: 'password', message: expect.stringMatching(/common password/) });
      const personal = (await signup({ password: 'LuxeHairStudio2026' }).expect(400)).body.error.details.issues;
      expect(personal[0]).toMatchObject({ path: 'password', message: expect.stringMatching(/name, email or business/) });
      expect((await signup({ timeZone: 'Mars/Olympus' }).expect(400)).body.error.details.issues[0].path).toBe('timeZone');
      await signup({ industry: 'casino' }).expect(400);
      await signup({ currency: 'dollars' }).expect(400);
      await signup({ email: 'not-an-email' }).expect(400);
    });

    it('normalises Unicode passwords (NFKC), so the same passphrase typed differently still signs in', async () => {
      const composed = 'café au lait près du marché';
      const r = await signup({ password: composed }).expect(201);
      const email = r.body.user.email as string;
      await http().post('/v1/auth/login').send({ email, password: composed.normalize('NFD') }).expect(200);
    });

    it('duplicate email -> generic 422, nothing created', async () => {
      const a = await signup().expect(201);
      const email = a.body.user.email;
      const before = await ownerDb.tenant.count();
      const dup = await signup({ email, businessName: 'Other' }).expect(422);
      expect(dup.body.error.code).toBe('POLICY_VIOLATION');
      expect(dup.body.error.message).not.toMatch(/exists|taken|registered/i);
      // Case-insensitive (citext).
      await signup({ email: email.toUpperCase(), businessName: 'Other' }).expect(422);
      expect(await ownerDb.tenant.count()).toBe(before);
    });
  });

  describe('GET /v1/admin/industry-templates', () => {
    it('lists every industry with services and models', async () => {
      const s = await signup().expect(201);
      const r = await http().get('/v1/admin/industry-templates').set(auth(s.body.accessToken)).expect(200);
      expect(r.body.items.map((i: { industry: string }) => i.industry)).toEqual([...INDUSTRIES]);
      const fitness = r.body.items.find((i: { industry: string }) => i.industry === 'fitness');
      expect(fitness.models).toEqual(['CAPACITY_SESSION', 'TIME_SLOT']);
      expect(r.body.items[0]).toMatchObject({ industry: 'restaurant', tableTemplate: 'restaurant.v1', models: ['TABLE_PARTY'] });
    });
  });

  describe('POST /v1/admin/setup/industry', () => {
    for (const industry of INDUSTRIES.filter((i) => i !== 'restaurant') as Industry[]) {
      it(`${industry}: applies the template, then go-live succeeds`, async () => {
        const s = await signup({ industry, businessName: `Biz ${industry}`, currency: 'CAD', timeZone: 'America/Toronto' }).expect(201);
        const tok = s.body.accessToken;
        const rid = s.body.memberships[0].tenantId;
        const tpl = INDUSTRY_TEMPLATES[industry];

        const early = await http().post('/v1/admin/tenant/go-live').set(auth(tok)).expect(422);
        expect(early.body.error.details.missing).toEqual(['hasServices', 'hasResources', 'hasBookableService', 'hasPlan']);

        const r = await http().post('/v1/admin/setup/industry').set(auth(tok)).send({ template: industry }).expect(200);
        expect(r.body).toMatchObject({ industry, templateVersion: `${industry}.v1`, next: 'POST /v1/admin/tenant/go-live' });
        expect(r.body.services.map((x: { name: string }) => x.name)).toEqual(tpl.services.map((x) => x.service.name));
        expect(r.body.resources).toHaveLength(tpl.resources.length);

        const db = await asTenant(rid, async (tx) => ({
          services: await tx.service.findMany({ include: { links: true } }),
          resources: await tx.resource.findMany({ include: { hours: true } }),
          periods: await tx.servicePeriod.count(),
          sessions: await tx.session.findMany(),
          allocations: await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "ResourceAllocation" WHERE "sessionId" IS NOT NULL AND active`,
          rates: await tx.rateOverride.findMany(),
          audit: await tx.auditLog.findMany({ where: { action: 'setup.industry' } }),
        }));
        expect(db.services).toHaveLength(tpl.services.length);
        expect(db.services.every((x) => x.currency === 'CAD')).toBe(true);
        expect(db.services.reduce((a, x) => a + x.links.length, 0)).toBe(tpl.services.reduce((a, x) => a + x.links.length, 0));
        expect(db.periods).toBe(tpl.businessHours.reduce((a, h) => a + h.weekdays.length, 0));
        expect(db.resources.reduce((a, x) => a + x.hours.length, 0)).toBe(tpl.resources.reduce((a, x) => a + (x.hours ?? []).reduce((b, h) => b + h.weekdays.length, 0), 0));
        expect(db.audit).toHaveLength(1);

        const sessionRules = tpl.services.flatMap((x) => x.sessions ?? []);
        if (sessionRules.length) {
          expect(db.sessions.length).toBeGreaterThan(0);
          expect(r.body.sessions).toBe(db.sessions.length);
          const now = Date.now();
          const horizon = DateTime.now().setZone('America/Toronto').startOf('day').plus({ days: TEMPLATE_SESSION_DAYS }).toMillis();
          for (const x of db.sessions) {
            expect(x.startAt.getTime()).toBeGreaterThan(now);
            expect(x.startAt.getTime()).toBeLessThan(horizon);
            const local = DateTime.fromJSDate(x.startAt).setZone('America/Toronto');
            const svc = db.services.find((sv) => sv.id === x.serviceId)!;
            const rules = tpl.services.find((ts) => ts.service.name === svc.name)!.sessions!;
            expect(rules.some((rule) => rule.weekdays.includes(local.weekday) && rule.times.includes(local.toFormat('HH:mm')) && rule.capacity === x.capacity)).toBe(true);
            expect(x.endAt.getTime() - x.startAt.getTime()).toBe(svc.durationMinutes * 60_000);
          }
          // Instructors are allocated (exclusion constraint guards them).
          expect(db.allocations[0]!.n).toBe(db.sessions.filter((x) => x.resourceId).length);
        } else expect(db.sessions).toHaveLength(0);

        if (industry === 'hotel') {
          expect(db.rates.length).toBeGreaterThan(0);
          for (const rate of db.rates) expect([5, 6]).toContain(DateTime.fromISO(rate.date).weekday);
        } else expect(db.rates).toHaveLength(0);

        const view = await http().get('/v1/admin/tenant').set(auth(tok)).expect(200);
        expect(view.body.setup).toEqual({ hasServices: true, hasResources: true, hasBookableService: true, hasPlan: false });
        await givePlan(rid);
        const live = await http().post('/v1/admin/tenant/go-live').set(auth(tok)).expect(200);
        expect(live.body).toMatchObject({ status: 'LIVE', industry });

        // Not DRAFT any more -> 422.
        const again = await http().post('/v1/admin/setup/industry').set(auth(tok)).send({ template: industry }).expect(422);
        expect(again.body.error.code).toBe('POLICY_VIOLATION');
      });
    }

    it('restaurant: records the industry and points to auto-populate; go-live then needs tables', async () => {
      const s = await signup({ industry: 'restaurant', businessName: 'Trattoria Nuova', currency: 'EUR', timeZone: 'Europe/Rome' }).expect(201);
      const tok = s.body.accessToken;
      const rid = s.body.memberships[0].tenantId;
      const r = await http().post('/v1/admin/setup/industry').set(auth(tok)).send({ template: 'restaurant' }).expect(200);
      expect(r.body).toMatchObject({ industry: 'restaurant', tableTemplate: 'restaurant.v1', next: 'POST /v1/admin/setup/auto-populate', services: [] });
      const early = await http().post('/v1/admin/tenant/go-live').set(auth(tok)).expect(422);
      expect(early.body.error.details.missing).toEqual(['hasTables', 'hasPeriods', 'hasPlan']);
      const ap = await http().post('/v1/admin/setup/auto-populate').set(auth(tok)).send({ tableCount: 8 }).expect(200);
      expect(ap.body.rules.currency).toBe('EUR'); // currency chosen at signup is kept
      // Everything else is ready: only the plan is missing, with its own message.
      const unpaid = await http().post('/v1/admin/tenant/go-live').set(auth(tok)).expect(422);
      expect(unpaid.body.error).toMatchObject({ message: 'Choose a plan and complete the payment before going live', details: { missing: ['hasPlan'] } });
      await givePlan(rid);
      await http().post('/v1/admin/tenant/go-live').set(auth(tok)).expect(200);
    });

    it('refused when the tenant already has services, for HOST, and for unknown templates', async () => {
      const s = await signup().expect(201);
      const tok = s.body.accessToken;
      await http().post('/v1/admin/setup/industry').set(auth(tok)).send({ template: 'salon' }).expect(200);
      const twice = await http().post('/v1/admin/setup/industry').set(auth(tok)).send({ template: 'auto' }).expect(422);
      expect(twice.body.error.details).toMatchObject({ services: 4 });
      await http().post('/v1/admin/setup/industry').set(auth(tok)).send({ template: 'casino' }).expect(400);

      const fx = await createRestaurantTenant({ status: 'DRAFT' });
      const login = async (email: string) => (await http().post('/v1/auth/login').send({ email, password: 'password123' }).expect(200)).body.accessToken as string;
      await http().post('/v1/admin/setup/industry').set(auth(await login(fx.users.HOST.email))).send({ template: 'fitness' }).expect(403);
      await http().post('/v1/admin/setup/industry').set(auth(await login(fx.users.MANAGER.email))).send({ template: 'fitness' }).expect(200);
      // LIVE fixture tenant -> 422.
      const live = await createRestaurantTenant();
      await http().post('/v1/admin/setup/industry').set(auth(await login(live.users.OWNER.email))).send({ template: 'salon' }).expect(422);
    });

    it('go-live for a service business needs a bookable service (resources or upcoming sessions)', async () => {
      const s = await signup({ industry: 'fitness', businessName: 'Gym' }).expect(201);
      const tok = s.body.accessToken;
      const rid = s.body.memberships[0].tenantId;
      await givePlan(rid);
      await http().post('/v1/admin/setup/industry').set(auth(tok)).send({ template: 'fitness' }).expect(200);
      // Remove every session and every link: nothing is bookable any more.
      await asTenant(rid, async (tx) => {
        await tx.$executeRaw`DELETE FROM "ResourceAllocation"`;
        await tx.session.deleteMany({});
        await tx.serviceResource.deleteMany({});
      });
      const r = await http().post('/v1/admin/tenant/go-live').set(auth(tok)).expect(422);
      expect(r.body.error.details.missing).toEqual(['hasBookableService']);
      // Deactivated resources do not count either.
      const pt = await asTenant(rid, (tx) => tx.service.findFirstOrThrow({ where: { name: 'Personal training' } }));
      const res = await asTenant(rid, (tx) => tx.resource.findFirstOrThrow({ where: { name: 'Taylor Brooks' } }));
      await asTenant(rid, (tx) => tx.serviceResource.create({ data: { tenantId: rid, serviceId: pt.id, resourceId: res.id, role: 'trainer' } }));
      await asTenant(rid, (tx) => tx.resource.update({ where: { id: res.id }, data: { active: false } }));
      await http().post('/v1/admin/tenant/go-live').set(auth(tok)).expect(422);
      await asTenant(rid, (tx) => tx.resource.update({ where: { id: res.id }, data: { active: true } }));
      await http().post('/v1/admin/tenant/go-live').set(auth(tok)).expect(200);
    });
  });
});
