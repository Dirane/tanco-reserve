import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurant, localInstant } from './helpers/fixtures';
import { HoldExpiryService } from '../src/worker/hold-expiry.service';
import { OutboxRelayService } from '../src/worker/outbox-relay.service';
import { workerTestModule } from './worker-helpers';
import { addResource, addService, addSession, at, confirmBody, createTenant, localDate, sys } from './universal-helpers';

describe('waitlist', () => {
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
  /** Relay + run jobs until quiet (handling an event can emit new events, e.g. waitlist.offered.v1). */
  const work = async () => {
    for (let i = 0; i < 5; i++) {
      const n = await w.mod.get(OutboxRelayService).drain();
      await w.runQueued();
      if (n === 0) return;
    }
  };
  const join = (body: Record<string, unknown>) => http.post('/v1/public/waitlist').send(body);

  /** One stylist, one 60-min service, the only 10:00 slot booked. */
  async function fullSalon() {
    const t = await createTenant({ open: '10:00', close: '11:00' });
    const alex = await addResource(t.restaurant.id, { name: 'Alex' });
    const svc = await addService(t.restaurant.id, 'TIME_SLOT', { name: 'Colour', durationMinutes: 60 }, [{ resourceId: alex.id }]);
    const h = await http.post('/v1/public/booking-holds').send({ tenant: t.slug, service_id: svc.id, start: at(date, '10:00') }).expect(201);
    const b = await http.post('/v1/public/bookings').send(confirmBody(h.body.hold_token)).expect(201);
    return { ...t, svc, manageToken: b.body.manage_token as string };
  }
  const entry = (t: { slug: string }, svcId: string, name: string, extra: Record<string, unknown> = {}) =>
    join({ tenant: t.slug, service_id: svcId, date, party_size: 1, guest: { name, email: `${name.toLowerCase()}@example.com`, phone: '+13125550123' }, ...extra });

  it('join -> position; validation; status view; leave', async () => {
    const s = await fullSalon();
    const a = await entry(s, s.svc.id, 'First').expect(201);
    expect(a.body).toMatchObject({ reference: expect.stringMatching(/^WL-/), status: 'WAITING', position: 1, token: expect.any(String) });
    const b = await entry(s, s.svc.id, 'Second').expect(201);
    expect(b.body.position).toBe(2);
    const v = await http.get(`/v1/public/waitlist/${b.body.token}`).expect(200);
    expect(v.body).toMatchObject({ status: 'WAITING', position: 2, date, service: { name: 'Colour' }, offer: null });

    await join({ tenant: s.slug, service_id: s.svc.id, date: '2020-01-01', party_size: 1, guest: { name: 'x', email: 'x@example.com' } }).expect(400);
    await join({ tenant: s.slug, service_id: s.svc.id, date, party_size: 1, guest: { name: 'x' } }).expect(400);
    await join({ tenant: s.slug, service_id: 'nope', date, party_size: 1, guest: { name: 'x', email: 'x@example.com' } }).expect(404);
    await join({ tenant: s.slug, date, party_size: 1, guest: { name: 'x', email: 'x@example.com' } }).expect(400); // services tenant needs service_id
    await join({ tenant: s.slug, service_id: s.svc.id, date, party_size: 1, preferred_from: '12:00', preferred_to: '11:00', guest: { name: 'x', email: 'x@example.com' } }).expect(400);

    const left = await http.post(`/v1/public/waitlist/${a.body.token}/cancel`).expect(200);
    expect(left.body.status).toBe('CANCELLED');
    expect((await http.get(`/v1/public/waitlist/${b.body.token}`).expect(200)).body.position).toBe(1);
    await http.get('/v1/public/waitlist/unknown-token').expect(404);
  });

  it('cancellation -> automatic offer (email + SMS with claim link) -> claim -> BOOKED', async () => {
    const s = await fullSalon();
    const first = await entry(s, s.svc.id, 'First').expect(201);
    await entry(s, s.svc.id, 'Second').expect(201);
    await work();
    await ownerDb.simMessage.deleteMany();

    await http.post(`/v1/public/bookings/${s.manageToken}/cancel`).send({}).expect(200);
    await work();

    const e1 = await sys.waitlistEntry.findUniqueOrThrow({ where: { token: first.body.token } });
    expect(e1.status).toBe('OFFERED');
    const offer = await sys.reservation.findUniqueOrThrow({ where: { id: e1.offerReservationId! } });
    expect(offer).toMatchObject({ status: 'HELD', serviceId: s.svc.id, startAt: new Date(at(date, '10:00')) });
    expect(offer.holdExpiresAt!.getTime() - Date.now()).toBeGreaterThan(29 * 60_000);
    expect(e1.offerExpiresAt!.getTime()).toBe(offer.holdExpiresAt!.getTime());
    expect((await sys.waitlistEntry.findFirstOrThrow({ where: { name: 'Second' } })).status).toBe('WAITING');

    const claim = `http://localhost:3000/${s.slug}/claim/${offer.holdToken}`;
    const msgs = await ownerDb.simMessage.findMany({ where: { to: { in: ['first@example.com', '+13125550123'] } } });
    const email = msgs.find((m) => m.channel === 'email' && m.subject?.startsWith('A spot opened up'))!;
    expect(email.body).toContain(claim);
    expect(email.html).toContain(claim);
    const notes = await sys.notification.findMany({ where: { reservationId: offer.id } });
    expect(notes.map((n) => [n.type, n.channel, n.status, n.lastError])).toContainEqual(['waitlist_offer', 'sms', 'SENT', null]);
    expect(msgs.find((m) => m.channel === 'sms')!.body).toContain(claim);

    const view = await http.get(`/v1/public/waitlist/${first.body.token}`).expect(200);
    expect(view.body).toMatchObject({ status: 'OFFERED', offer: { claim_url: claim } });
    const hold = await http.get(`/v1/public/booking-holds/${offer.holdToken}`).expect(200);
    expect(hold.body).toMatchObject({ status: 'HELD', waitlist_offer: true, service: { name: 'Colour' } });

    const b = await http.post('/v1/public/bookings').send(confirmBody(offer.holdToken!, { guest: { name: 'First', email: 'first@example.com' } })).expect(201);
    expect(b.body.status).toBe('CONFIRMED');
    expect((await sys.waitlistEntry.findUniqueOrThrow({ where: { id: e1.id } })).status).toBe('BOOKED');
  });

  it('an offer that lapses is EXPIRED and the next entry gets the offer; duplicate events offer once', async () => {
    const s = await fullSalon();
    await entry(s, s.svc.id, 'First').expect(201);
    await entry(s, s.svc.id, 'Second').expect(201);
    await entry(s, s.svc.id, 'Third').expect(201);
    await http.post(`/v1/public/bookings/${s.manageToken}/cancel`).send({}).expect(200);
    await w.mod.get(OutboxRelayService).drain();
    // Deliver the cancellation event three times (at-least-once relay).
    const job = w.queue.jobs.find((j) => j.data.type === 'reservation.cancelled.v1')!;
    await Promise.all([w.events.handle(job.data), w.events.handle(job.data)]);
    await w.events.handle(job.data);
    expect(await sys.waitlistEntry.count({ where: { status: 'OFFERED' } })).toBe(1);
    expect(await sys.reservation.count({ where: { status: 'HELD' } })).toBe(1);
    await w.runQueued();

    const expired = await w.mod.get(HoldExpiryService).run(new Date(Date.now() + 31 * 60_000));
    expect(expired).toHaveLength(1);
    expect((await sys.waitlistEntry.findFirstOrThrow({ where: { name: 'First' } })).status).toBe('EXPIRED');
    await work();
    expect((await sys.waitlistEntry.findFirstOrThrow({ where: { name: 'Second' } })).status).toBe('OFFERED');
    expect((await sys.waitlistEntry.findFirstOrThrow({ where: { name: 'Third' } })).status).toBe('WAITING');
  });

  it('entries outside the preferred window or too large are skipped; a cancelled session is not a trigger', async () => {
    const s = await fullSalon();
    await entry(s, s.svc.id, 'Late', { preferred_from: '15:00', preferred_to: '17:00' }).expect(201);
    await entry(s, s.svc.id, 'Fits', { preferred_from: '09:00', preferred_to: '12:00' }).expect(201);
    await http.post(`/v1/public/bookings/${s.manageToken}/cancel`).send({}).expect(200);
    await work();
    expect((await sys.waitlistEntry.findFirstOrThrow({ where: { name: 'Late' } })).status).toBe('WAITING');
    expect((await sys.waitlistEntry.findFirstOrThrow({ where: { name: 'Fits' } })).status).toBe('OFFERED');

    // Session cancelled by the business: its bookings are cancelled but nobody is offered anything.
    const yoga = await addService(s.restaurant.id, 'CAPACITY_SESSION', { name: 'Yoga', maxQuantity: 2 });
    const session = await addSession(s.restaurant.id, yoga.id, at(date, '18:00'), { capacity: 1 });
    const h = await http.post('/v1/public/booking-holds').send({ tenant: s.slug, service_id: yoga.id, session_id: session.id }).expect(201);
    await http.post('/v1/public/bookings').send(confirmBody(h.body.hold_token)).expect(201);
    await join({ tenant: s.slug, service_id: yoga.id, date, party_size: 1, guest: { name: 'Yogi', email: 'yogi@example.com' } }).expect(201);
    const owner = (await http.post('/v1/auth/login').send({ email: s.users.OWNER.email, password: 'password123' }).expect(200)).body.accessToken;
    await http.post(`/v1/admin/sessions/${session.id}/cancel`).set({ Authorization: `Bearer ${owner}` }).send({ reason: 'Studio flooded' }).expect(200);
    await work();
    expect((await sys.waitlistEntry.findFirstOrThrow({ where: { name: 'Yogi' } })).status).toBe('WAITING');
    const notices = await ownerDb.simMessage.findMany({ where: { to: 'ana@example.com', subject: { startsWith: 'Cancelled by' } } });
    expect(notices).toHaveLength(1);
    expect(notices[0]!.body).toContain('Studio flooded');
  });

  it('restaurant waitlist: a freed table is offered inside the preferred window', async () => {
    const { restaurant } = await createRestaurant({ slug: 'wl-resto', tableCount: 1 });
    const start = localInstant(date, '19:00');
    const h = await http.post('/v1/public/booking-holds').send({ tenant: 'wl-resto', start, party_size: 4 }).expect(201);
    const b = await http.post('/v1/public/bookings').send(confirmBody(h.body.hold_token)).expect(201);
    const e = await join({ tenant: 'wl-resto', date, party_size: 4, preferred_from: '19:00', preferred_to: '19:30', guest: { name: 'Table', email: 'table@example.com' } }).expect(201);
    expect(e.body.position).toBe(1);
    await http.post(`/v1/public/bookings/${b.body.manage_token}/cancel`).send({}).expect(200);
    await work();
    const row = await sys.waitlistEntry.findUniqueOrThrow({ where: { token: e.body.token } });
    expect(row.status).toBe('OFFERED');
    const offer = await sys.reservation.findUniqueOrThrow({ where: { id: row.offerReservationId! } });
    expect(offer).toMatchObject({ restaurantId: restaurant.id, status: 'HELD', model: 'TABLE_PARTY', partySize: 4 });
    expect(offer.startAt.toISOString()).toBe(start);
    const email = await ownerDb.simMessage.findFirstOrThrow({ where: { to: 'table@example.com' } });
    expect(email.body).toContain('Table for 4');
  });

  it('admin: list, manual offer (409 when nothing is free), cancel an offer releases its hold', async () => {
    const s = await fullSalon();
    const owner = (await http.post('/v1/auth/login').send({ email: s.users.HOST.email, password: 'password123' }).expect(200)).body.accessToken;
    const authz = { Authorization: `Bearer ${owner}` };
    await entry(s, s.svc.id, 'Manual').expect(201);
    const list = await http.get('/v1/admin/waitlist').set(authz).expect(200);
    expect(list.body.items).toHaveLength(1);
    const id = list.body.items[0].id;
    expect(list.body.items[0]).toMatchObject({ name: 'Manual', serviceName: 'Colour', status: 'WAITING' });

    const busy = await http.post(`/v1/admin/waitlist/${id}/offer`).set(authz).expect(409);
    expect(busy.body.error.code).toBe('SLOT_UNAVAILABLE');
    // Free the slot without triggering the worker, then offer by hand.
    await sys.reservation.updateMany({ where: { status: 'CONFIRMED' }, data: { status: 'CANCELLED' } });
    await sys.resourceAllocation.updateMany({ data: { active: false } });
    const offered = await http.post(`/v1/admin/waitlist/${id}/offer`).set(authz).expect(200);
    expect(offered.body).toMatchObject({ status: 'OFFERED', offerReservationId: expect.any(String) });
    await http.post(`/v1/admin/waitlist/${id}/offer`).set(authz).expect(422);

    const cancelled = await http.post(`/v1/admin/waitlist/${id}/cancel`).set(authz).expect(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    expect((await sys.reservation.findUniqueOrThrow({ where: { id: offered.body.offerReservationId } })).status).toBe('CANCELLED');
    expect((await http.get('/v1/admin/waitlist?status=CANCELLED').set(authz).expect(200)).body.items).toHaveLength(1);
    await http.post('/v1/admin/waitlist/nope/offer').set(authz).expect(404);
  });
});
