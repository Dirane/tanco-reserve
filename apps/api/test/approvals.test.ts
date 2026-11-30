import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { HoldExpiryService } from '../src/worker/hold-expiry.service';
import { OutboxRelayService } from '../src/worker/outbox-relay.service';
import { workerTestModule } from './worker-helpers';
import { addResource, addService, asTenant, at, confirmBody, createTenant, localDate, sys } from './universal-helpers';

describe('approval workflow', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let w: Awaited<ReturnType<typeof workerTestModule>>;
  beforeAll(async () => {
    app = await bootApp();
    http = request(app.getHttpServer());
    w = await workerTestModule();
  });
  afterAll(async () => {
    await app.close();
    await w.mod.close();
    await ownerDb.$disconnect();
    await sys.$disconnect();
  });
  beforeEach(async () => {
    await resetDb();
    w.queue.jobs = [];
  });

  const date = localDate(3);
  const login = async (email: string) => (await http.post('/v1/auth/login').send({ email, password: 'password123' }).expect(200)).body.accessToken as string;

  /** Consultation that needs approval; optional deposit. Returns a confirmed-by-customer request. */
  async function request_(opts: { deposit?: boolean } = {}) {
    const t = await createTenant({ industry: 'consulting' });
    const adv = await addResource(t.restaurant.id, { name: 'Advisor' });
    const svc = await addService(
      t.restaurant.id,
      'TIME_SLOT',
      { name: 'Consultation', durationMinutes: 60, priceMinor: 10000, requiresApproval: true, ...(opts.deposit ? { paymentMode: 'DEPOSIT', depositMinor: 2500 } : {}) },
      [{ resourceId: adv.id }],
    );
    const h = await http.post('/v1/public/booking-holds').send({ tenant: t.slug, service_id: svc.id, start: at(date, '10:00') }).expect(201);
    const b = await http.post('/v1/public/bookings').send(confirmBody(h.body.hold_token)).expect(opts.deposit ? 202 : 201);
    let paymentSession: string | null = null;
    if (opts.deposit) {
      expect(b.body.status).toBe('PENDING_PAYMENT');
      paymentSession = String(b.body.checkout_url).split('/').pop()!;
      await http.post(`/v1/dev/sim/checkout/${paymentSession}/pay`).expect(200);
    } else expect(b.body.status).toBe('PENDING_APPROVAL');
    const res = await sys.reservation.findUniqueOrThrow({ where: { manageToken: b.body.manage_token } });
    expect(res.status).toBe('PENDING_APPROVAL');
    return { t, svc, res, manageToken: b.body.manage_token as string, paymentSession, host: await login(t.users.HOST.email) };
  }

  const status = (token: string, id: string, body: object) =>
    http.post(`/v1/admin/bookings/${id}/status`).set({ Authorization: `Bearer ${token}` }).send(body);

  async function deliver() {
    await w.mod.get(OutboxRelayService).drain();
    await w.runQueued();
    return ownerDb.simMessage.findMany({ where: { channel: 'email' }, orderBy: { createdAt: 'asc' } });
  }

  it('approvals list -> approve (HOST may): CONFIRMED, approvedAt, approved email; inventory kept throughout', async () => {
    const r = await request_();
    const list = await http.get('/v1/admin/approvals').set({ Authorization: `Bearer ${r.host}` }).expect(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({ id: r.res.id, status: 'PENDING_APPROVAL', serviceName: 'Consultation', approvalExpiresAt: expect.any(String) });
    // The pending request already holds the advisor.
    await http.post('/v1/public/booking-holds').send({ tenant: r.t.slug, service_id: r.svc.id, start: at(date, '10:00') }).expect(409);

    const first = await deliver();
    expect(first.map((e) => e.subject)).toEqual([expect.stringMatching(/^Request received/)]);
    expect(first[0]!.body).toContain('Nothing is confirmed yet');

    const ok = await status(r.host, r.res.id, { status: 'CONFIRMED' }).expect(200);
    expect(ok.body).toMatchObject({ status: 'CONFIRMED', approvedAt: expect.any(String), approvalExpiresAt: null });
    expect((await http.get('/v1/admin/approvals').set({ Authorization: `Bearer ${r.host}` }).expect(200)).body.items).toHaveLength(0);
    const events = (await sys.outboxEvent.findMany({ orderBy: { createdAt: 'asc' } })).map((e) => e.type);
    expect(events).toEqual(expect.arrayContaining(['reservation.pending_approval.v1', 'reservation.approved.v1']));

    const emails = await deliver();
    const subjects = emails.map((e) => e.subject);
    expect(subjects).toEqual([expect.stringMatching(/^Request received/), expect.stringMatching(/^Approved/)]);
    const approved = emails.find((e) => e.subject?.startsWith('Approved'))!;
    expect(approved.body).toContain('Consultation with Advisor');
    expect(approved.body).not.toMatch(/\btable\b/i);
    // Approving twice is an invalid transition.
    await status(r.host, r.res.id, { status: 'CONFIRMED' }).expect(409);
  });

  it('reject needs a reason, refunds a paid deposit, frees the advisor and emails the reason', async () => {
    const r = await request_({ deposit: true });
    await status(r.host, r.res.id, { status: 'REJECTED' }).expect(400);
    const rej = await status(r.host, r.res.id, { status: 'REJECTED', reason: 'Fully booked that week <b>sorry</b>' }).expect(200);
    expect(rej.body).toMatchObject({ status: 'REJECTED', rejectReason: 'Fully booked that week <b>sorry</b>' });
    expect(await sys.payment.findFirstOrThrow({ where: { sessionId: r.paymentSession! } })).toMatchObject({ status: 'REFUNDED', refundedMinor: 2500 });
    expect(await sys.resourceAllocation.count({ where: { active: true } })).toBe(0);
    await http.post('/v1/public/booking-holds').send({ tenant: r.t.slug, service_id: r.svc.id, start: at(date, '10:00') }).expect(201);

    const emails = await deliver();
    const declined = emails.find((e) => e.subject?.startsWith('Request declined'))!;
    expect(declined.body).toContain('Fully booked that week <b>sorry</b>');
    expect(declined.html).toContain('Fully booked that week &lt;b&gt;sorry&lt;/b&gt;'); // escaped
    expect(declined.body).toContain('$25.00');
  });

  it('unanswered requests expire through the state machine and are refunded; holds expire the same way', async () => {
    const r = await request_({ deposit: true });
    const holds = w.mod.get(HoldExpiryService);
    expect(await holds.run()).toEqual([]); // not due yet
    // A plain hold of another service that ran out.
    const quick = await addService(r.t.restaurant.id, 'TIME_SLOT', { name: 'Quick', durationMinutes: 30 }, [{ resourceId: (await addResource(r.t.restaurant.id, { name: 'B' })).id }]);
    const hold = await http.post('/v1/public/booking-holds').send({ tenant: r.t.slug, service_id: quick.id, start: at(date, '12:00') }).expect(201);
    await asTenant(r.t.restaurant.id, (tx) => tx.reservation.updateMany({ where: { holdToken: hold.body.hold_token }, data: { holdExpiresAt: new Date(Date.now() - 1000) } }));

    const later = new Date(Date.now() + 49 * 3_600_000);
    const [a, b] = await Promise.all([holds.run(later), holds.run(later)]);
    const all = [...a, ...b];
    expect(all.map((x) => x.old_status).sort()).toEqual(['HELD', 'PENDING_APPROVAL']); // each once across both runs
    const res = await sys.reservation.findUniqueOrThrow({ where: { id: r.res.id } });
    expect(res).toMatchObject({ status: 'EXPIRED', approvalExpiresAt: null });
    expect(await sys.payment.findFirstOrThrow({ where: { sessionId: r.paymentSession! } })).toMatchObject({ status: 'REFUNDED', refundedMinor: 2500 });
    expect(await sys.resourceAllocation.count({ where: { active: true } })).toBe(0);
    const audits = await sys.auditLog.findMany({ where: { action: 'reservation.expired' } });
    expect(audits).toHaveLength(2);
    expect(audits.map((x) => (x.after as { reason: string }).reason).sort()).toEqual(['approval expired', 'hold expired']);
    expect(await holds.run(later)).toEqual([]);
    // The customer sees the outcome and can no longer cancel.
    const view = await http.get(`/v1/public/bookings/${r.manageToken}`).expect(200);
    expect(view.body).toMatchObject({ status: 'EXPIRED', can_cancel: false });
  });

  it('a customer can cancel a pending request before the cutoff', async () => {
    const r = await request_();
    const c = await http.post(`/v1/public/bookings/${r.manageToken}/cancel`).send({ reason: 'changed my mind' }).expect(200);
    expect(c.body.status).toBe('CANCELLED');
  });
});
