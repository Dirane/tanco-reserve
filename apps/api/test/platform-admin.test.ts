import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import type { INestApplication } from '@nestjs/common';
import { PLATFORM_ACCESS_LEVELS, type PlatformPermission } from '@tanco/shared';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurantTenant, givePlan } from './helpers/fixtures';
import { RemindersService } from '../src/control-plane/reminders.service';
import { csvCell } from '../src/control-plane/admin.service';
import { PrismaService } from '../src/db/prisma.service';

const DAY = 86_400_000;

/** Platform administration: helping business admins, notes, payment reminders, plan actions, reports and exports. */
describe('platform administration', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  beforeAll(async () => (app = await bootApp()));
  afterAll(async () => {
    await app.close();
    await ownerDb.$disconnect();
  });
  beforeEach(resetDb);

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const login = (email: string, password = 'password123') => http().post('/v1/auth/login').send({ email, password });
  async function staff(permissions: readonly PlatformPermission[]) {
    const email = `staff-${Math.random().toString(36).slice(2, 7)}@tanco.test`;
    const u = await ownerDb.user.create({ data: { email, name: 'Sam Staff', passwordHash: await bcrypt.hash('password123', 4), isPlatformAdmin: true, mfaEnabled: true, platformPermissions: [...permissions] } });
    const r = await login(email).expect(200);
    const msg = await ownerDb.simMessage.findFirstOrThrow({ where: { to: email, subject: { contains: 'code' } }, orderBy: { createdAt: 'desc' } });
    const code = /\b(\d{6})\b/.exec(`${msg.subject} ${msg.body}`)![1]!;
    return { id: u.id, token: (await http().post('/v1/auth/mfa/verify').send({ challengeId: r.body.challengeId, code }).expect(200)).body.accessToken as string };
  }
  type OwnerTx = Parameters<Parameters<typeof ownerDb.$transaction>[0]>[0];
  const asTenant = <T>(rid: string, fn: (tx: OwnerTx) => Promise<T>) =>
    ownerDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${rid}, true)`;
      return fn(tx);
    });
  const lastMail = (to: string) => ownerDb.simMessage.findFirst({ where: { to }, orderBy: { createdAt: 'desc' } });

  it("support resets a business admin's password: emailed only to them, sessions signed out, new password at next sign-in", async () => {
    const fx = await createRestaurantTenant();
    const support = await staff(PLATFORM_ACCESS_LEVELS.support);
    const ownerToken = (await login(fx.users.OWNER.email).expect(200)).body.accessToken as string;
    await http().get('/v1/admin/tenant').set(auth(ownerToken)).expect(200);

    const detail = await http().get(`/v1/platform/tenants/${fx.tenant.id}`).set(auth(support.token)).expect(200);
    const row = (role: string) => detail.body.team.find((m: { role: string }) => m.role === role);
    expect(row('OWNER')).toMatchObject({ canResetPassword: true, pendingPasswordChange: false });
    expect(row('OWNER').lastLoginAt).not.toBeNull();
    expect(row('HOST')).toMatchObject({ canResetPassword: false });

    const r = await http().post(`/v1/platform/tenants/${fx.tenant.id}/members/${fx.users.OWNER.id}/reset-password`).set(auth(support.token)).expect(200);
    expect(r.body).toEqual({ ok: true, email: fx.users.OWNER.email });
    expect(JSON.stringify(r.body)).not.toMatch(/password":/);
    // Signed out everywhere; the old password no longer works; the emailed one does, with a forced change.
    await http().get('/v1/admin/tenant').set(auth(ownerToken)).expect(401);
    await login(fx.users.OWNER.email).expect(401);
    const mail = await lastMail(fx.users.OWNER.email);
    expect(mail?.subject).toBe('Your Tanco Reserve password was reset');
    const temp = /Temporary password: (\S+)/.exec(mail!.body)![1]!;
    expect((await login(fx.users.OWNER.email, temp).expect(200)).body.mustChangePassword).toBe(true);

    // Hosts, other businesses' people and Tanco staff accounts can't be reset here.
    await http().post(`/v1/platform/tenants/${fx.tenant.id}/members/${fx.users.HOST.id}/reset-password`).set(auth(support.token)).expect(422);
    const other = await createRestaurantTenant();
    await http().post(`/v1/platform/tenants/${fx.tenant.id}/members/${other.users.OWNER.id}/reset-password`).set(auth(support.token)).expect(404);
    await asTenant(fx.tenant.id, (tx) => tx.membership.create({ data: { tenantId: fx.tenant.id, userId: support.id, role: 'MANAGER' } }));
    const staffReset = await http().post(`/v1/platform/tenants/${fx.tenant.id}/members/${support.id}/reset-password`).set(auth(support.token)).expect(422);
    expect(staffReset.body.error.message).toBe('This is a Tanco staff account: manage it under Staff.');

    // Needs tenants.support; recorded for the business and in the platform log (no secrets).
    const viewer = await staff(['tenants.view']);
    await http().post(`/v1/platform/tenants/${fx.tenant.id}/members/${fx.users.MANAGER.id}/reset-password`).set(auth(viewer.token)).expect(403);
    const audit = await asTenant(fx.tenant.id, (tx) => tx.auditLog.findMany({ where: { tenantId: fx.tenant.id, actorType: 'PLATFORM' } }));
    expect(audit.map((a) => a.action)).toEqual(['platform.password_reset']);
    expect(JSON.stringify(audit)).not.toContain(temp);
    expect((await ownerDb.platformAuditLog.findMany()).map((a) => a.action)).toEqual(['member.password_reset']);
  });

  it('internal notes are for Tanco staff only', async () => {
    const fx = await createRestaurantTenant();
    const support = await staff(PLATFORM_ACCESS_LEVELS.support);
    await http().post(`/v1/platform/tenants/${fx.tenant.id}/notes`).set(auth(support.token)).send({ body: '  ' }).expect(400);
    const n = await http().post(`/v1/platform/tenants/${fx.tenant.id}/notes`).set(auth(support.token)).send({ body: 'Owner asked about moving to Pro next month.' }).expect(201);
    expect(n.body).toMatchObject({ body: 'Owner asked about moving to Pro next month.', author: 'Sam Staff' });
    expect((await http().get(`/v1/platform/tenants/${fx.tenant.id}`).set(auth(support.token)).expect(200)).body.notes).toHaveLength(1);
    // The business's own API has no way to read them, and the request role can't either.
    await expect(app.get(PrismaService).tenantTx(fx.tenant.id, (tx) => tx.platformNote.findMany())).rejects.toThrow(/permission denied/);
  });

  it('payment reminders: the right one per business, owners only, not twice a day unless forced; automatic notices once per period', async () => {
    const unpaid = await createRestaurantTenant();
    const renewing = await createRestaurantTenant();
    const paidAhead = await createRestaurantTenant();
    const s = await givePlan(renewing.tenant.id, { months: 1 });
    await asTenant(renewing.tenant.id, (tx) => tx.subscription.update({ where: { id: s.id }, data: { currentPeriodEnd: new Date(Date.now() + 10 * DAY) } }));
    await givePlan(paidAhead.tenant.id, { months: 3 });
    const ops = await staff(PLATFORM_ACCESS_LEVELS.operations);
    await http().post('/v1/platform/billing/reminders').set(auth(ops.token)).send({ tenantIds: [unpaid.tenant.id] }).expect(403);

    const admin = await staff(PLATFORM_ACCESS_LEVELS.admin);
    const r = await http().post('/v1/platform/billing/reminders').set(auth(admin.token)).send({ tenantIds: [unpaid.tenant.id, renewing.tenant.id, paidAhead.tenant.id, 'nope'] }).expect(200);
    expect(r.body.sent.map((x: { kind: string; recipients: number }) => [x.kind, x.recipients])).toEqual([
      ['no_plan', 1],
      ['renewal_upcoming', 1],
    ]);
    expect(r.body.skipped.map((x: { reason: string }) => x.reason)).toEqual(['Nothing to remind about (the plan is paid and not due within 30 days)', 'Business not found']);
    expect((await lastMail(unpaid.users.OWNER.email))?.subject).toMatch(/^Finish setting up Test /);
    expect((await lastMail(renewing.users.OWNER.email))?.subject).toMatch(/^Your Test plan renews on /);
    // Only owners are emailed.
    expect(await ownerDb.simMessage.count({ where: { to: renewing.users.MANAGER.email } })).toBe(0);

    const again = await http().post('/v1/platform/billing/reminders').set(auth(admin.token)).send({ tenantIds: [unpaid.tenant.id] }).expect(200);
    expect(again.body).toMatchObject({ sent: [], skipped: [{ reason: 'The same reminder was sent in the last 24 hours' }] });
    await http().post('/v1/platform/billing/reminders').set(auth(admin.token)).send({ tenantIds: [unpaid.tenant.id], force: true }).expect(200);
    const detail = await http().get(`/v1/platform/tenants/${unpaid.tenant.id}`).set(auth(admin.token)).expect(200);
    expect(detail.body.reminders).toHaveLength(2);
    expect(detail.body.reminders[0]).toMatchObject({ kind: 'no_plan', by: 'Sam Staff', automatic: false });

    // Automatic: renewal notice 7 days ahead and a nudge after 3 unpaid days, once each.
    await ownerDb.tenant.update({ where: { id: unpaid.tenant.id }, data: { createdAt: new Date(Date.now() - 5 * DAY) } });
    const sub = await asTenant(renewing.tenant.id, (tx) => tx.subscription.findUniqueOrThrow({ where: { tenantId: renewing.tenant.id } }));
    const reminders = app.get(RemindersService);
    const inWindow = new Date(sub.currentPeriodEnd.getTime() - 5 * DAY);
    expect(await reminders.sendDue(inWindow)).toBe(2);
    expect(await reminders.sendDue(inWindow)).toBe(0);
  });

  it('Tanco can add free days, end a plan at period end and resume it; each change is logged for the business', async () => {
    const fx = await createRestaurantTenant();
    const sub = await givePlan(fx.tenant.id);
    const admin = await staff(PLATFORM_ACCESS_LEVELS.admin);
    const support = await staff(PLATFORM_ACCESS_LEVELS.support);
    await http().post(`/v1/platform/tenants/${fx.tenant.id}/subscription/extend`).set(auth(support.token)).send({ days: 7, reason: 'Outage on 2 Dec' }).expect(403);
    await http().post(`/v1/platform/tenants/${fx.tenant.id}/subscription/extend`).set(auth(admin.token)).send({ days: 7, reason: 'x' }).expect(400);
    const ext = await http().post(`/v1/platform/tenants/${fx.tenant.id}/subscription/extend`).set(auth(admin.token)).send({ days: 7, reason: 'Outage on 2 Dec' }).expect(200);
    expect(new Date(ext.body.periodEnd).getTime()).toBe(sub.currentPeriodEnd.getTime() + 7 * DAY);
    await http().post(`/v1/platform/tenants/${fx.tenant.id}/subscription/cancel`).set(auth(admin.token)).send({ reason: 'Owner asked by phone' }).expect(200);
    await http().post(`/v1/platform/tenants/${fx.tenant.id}/subscription/cancel`).set(auth(admin.token)).send({ reason: 'Owner asked by phone' }).expect(422);
    await http().post(`/v1/platform/tenants/${fx.tenant.id}/subscription/resume`).set(auth(admin.token)).send({ reason: 'Owner changed their mind' }).expect(200);
    const none = await createRestaurantTenant();
    await http().post(`/v1/platform/tenants/${none.tenant.id}/subscription/extend`).set(auth(admin.token)).send({ days: 7, reason: 'Goodwill gesture' }).expect(422);
    const audit = await asTenant(fx.tenant.id, (tx) => tx.auditLog.findMany({ where: { tenantId: fx.tenant.id, actorType: 'PLATFORM' }, orderBy: { at: 'asc' } }));
    expect(audit.map((a) => a.action)).toEqual(['platform.plan_extended', 'platform.plan_cancel', 'platform.plan_resume']);
  });

  it('overview, list filters by business type and plan state, reports and CSV exports', async () => {
    const a = await createRestaurantTenant({ slug: 'rest-a' });
    const b = await createRestaurantTenant({ slug: 'rest-b' });
    await ownerDb.tenant.update({ where: { id: b.tenant.id }, data: { name: '=HYPERLINK("http://x")', industry: 'salon' } });
    await givePlan(a.tenant.id);
    const admin = await staff(PLATFORM_ACCESS_LEVELS.admin);

    const o = await http().get('/v1/platform/overview').set(auth(admin.token)).expect(200);
    expect(o.body).toMatchObject({ businesses: { total: 2 }, subscriptions: { active: 1, withoutPlan: 1 } });
    expect(o.body.series).toHaveLength(12);
    expect(o.body.attention.unpaidDrafts).toEqual([]); // both LIVE in the fixture

    const ids = async (query: Record<string, string>) => (await http().get('/v1/platform/tenants').query(query).set(auth(admin.token)).expect(200)).body.items.map((x: { id: string }) => x.id);
    expect(await ids({ plan: 'none' })).toEqual([b.tenant.id]);
    expect(await ids({ plan: 'expiring' })).toEqual([]);
    expect(await ids({ plan: 'active', industry: 'restaurant' })).toEqual([a.tenant.id]);
    expect(await ids({ industry: 'salon' })).toEqual([b.tenant.id]);
    await http().get('/v1/platform/tenants').query({ plan: 'sometimes' }).set(auth(admin.token)).expect(400);

    const rep = await http().get('/v1/platform/reports').set(auth(admin.token)).expect(200);
    expect(rep.body.totals).toMatchObject({ newBusinesses: 2 });
    expect(rep.body.months).toHaveLength(12);
    await http().get('/v1/platform/reports').query({ from: '2026-05-01', to: '2026-01-01' }).set(auth(admin.token)).expect(400);

    const csv = await http().get('/v1/platform/exports/businesses.csv').set(auth(admin.token)).expect(200);
    expect(csv.headers['content-type']).toMatch(/^text\/csv/);
    expect(csv.headers['content-disposition']).toMatch(/attachment; filename="tanco-businesses-/);
    const lines = csv.text.trim().split('\r\n');
    expect(lines[0]).toMatch(/^business_id,name,slug,industry,status/);
    expect(lines).toHaveLength(3);
    // A name that looks like a formula is never run by a spreadsheet.
    expect(csv.text).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect((await http().get('/v1/platform/exports/bills.csv').set(auth(admin.token)).expect(200)).text).toMatch(/^bill_id,paid_at/);
    expect((await http().get('/v1/platform/exports/activity.csv').set(auth(admin.token)).expect(200)).text).toMatch(/^at,actor/);

    const support = await staff(PLATFORM_ACCESS_LEVELS.support);
    await http().get('/v1/platform/reports').set(auth(support.token)).expect(403);
    await http().get('/v1/platform/exports/businesses.csv').set(auth(support.token)).expect(403);
  });

  it('CSV cells are quoted and never start a formula', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('-5')).toBe("'-5");
    expect(csvCell(null)).toBe('');
  });
});
