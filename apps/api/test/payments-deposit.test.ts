import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurant, localDate, localInstant } from './helpers/fixtures';
import { SimulatedPaymentProvider } from '../src/integrations/payment/simulated-payment.provider';

/** BYPASSRLS client (tanco_worker) for test assertions; the owner role is subject to FORCE RLS. */
const sys = new PrismaClient({ datasourceUrl: process.env.SYSTEM_DATABASE_URL });

const guest = { name: 'Ana', email: 'ana@example.com', phone: '+13125550100' };

describe('deposits and payment webhooks', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  beforeAll(async () => {
    app = await bootApp();
    http = request(app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
    await ownerDb.$disconnect();
    await sys.$disconnect();
  });
  beforeEach(resetDb);

  const date = localDate(3);
  const at = (hhmm: string) => localInstant(date, hhmm);

  /** Hold party of 6 -> booking PENDING_PAYMENT with a checkout url. */
  async function pendingBooking(slug: string) {
    const h = await http.post('/v1/public/booking-holds').send({ tenant: slug, start: at('19:00'), party_size: 6 }).expect(201);
    expect(h.body).toMatchObject({ deposit_required: true, deposit: { amount_minor: 6000, currency: 'USD' } });
    const b = await http
      .post('/v1/public/bookings')
      .send({ hold_token: h.body.hold_token, guest, policy_accepted: true, consent_version: '2026-11-v1' })
      .expect(202); // PAYMENT_PENDING: accepted, final once the payment webhook confirms it
    const sessionId = String(b.body.checkout_url).split('/').pop()!;
    return { body: b.body, sessionId };
  }

  const webhook = (event: object, signature?: string) => {
    const raw = JSON.stringify(event);
    return http
      .post('/v1/webhooks/payments/simulated')
      .set('Content-Type', 'application/json')
      .set('tanco-signature', signature ?? SimulatedPaymentProvider.sign(raw))
      .send(raw);
  };

  const reservationOf = (manageToken: string) => sys.reservation.findUniqueOrThrow({ where: { manageToken }, include: { payments: true } });

  it('deposit flow: PENDING_PAYMENT + checkout_url -> sim pay -> CONFIRMED, payment SUCCEEDED', async () => {
    const { restaurant } = await createRestaurant({ slug: 'p-flow' });
    const { body, sessionId } = await pendingBooking('p-flow');
    expect(body.status).toBe('PENDING_PAYMENT');
    expect(body.checkout_url).toMatch(/^http:\/\/localhost:3000\/sim\/checkout\/cs_sim_/);
    expect(body.booking.deposit).toEqual({ amount_minor: 6000, currency: 'USD', status: 'REQUIRES_PAYMENT' });
    const pending = await reservationOf(body.manage_token);
    expect(pending.holdExpiresAt!.getTime() - Date.now()).toBeGreaterThan(14 * 60_000);

    const s = await http.get(`/v1/dev/sim/checkout/${sessionId}`).expect(200);
    expect(s.body).toMatchObject({ id: sessionId, amount_minor: 6000, currency: 'USD', status: 'OPEN', restaurant_name: restaurant.name });
    expect(s.body.success_url).toBe(`http://localhost:3000/manage/${body.manage_token}?paid=1`);
    expect(s.body.cancel_url).toBe('http://localhost:3000/p-flow?payment=cancelled');

    const pay = await http.post(`/v1/dev/sim/checkout/${sessionId}/pay`).expect(200);
    expect(pay.body).toEqual({ status: 'PAID', redirect_url: s.body.success_url });

    const res = await reservationOf(body.manage_token);
    expect(res.status).toBe('CONFIRMED');
    expect(res.payments).toHaveLength(1);
    expect(res.payments[0]).toMatchObject({ status: 'SUCCEEDED', amountMinor: 6000, sessionId });
    const types = (await sys.outboxEvent.findMany({ where: { restaurantId: restaurant.id } })).map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(['reservation.pending_payment.v1', 'reservation.confirmed.v1', 'payment.succeeded.v1']));
    const g = await http.get(`/v1/public/bookings/${body.manage_token}`).expect(200);
    expect(g.body.deposit.status).toBe('SUCCEEDED');
  });

  it('webhook delivered 3 times out of order -> confirmed once, one Payment', async () => {
    const { restaurant } = await createRestaurant({ slug: 'p-ooo' });
    const { body, sessionId } = await pendingBooking('p-ooo');
    const completed = { id: 'evt_1', type: 'checkout.session.completed', sessionId, amountMinor: 6000 };
    const failed = { id: 'evt_0', type: 'payment_failed', sessionId };
    await webhook(completed).expect(200, { received: true });
    await webhook(failed).expect(200, { received: true }); // older failure arrives late: ignored
    await webhook(completed).expect(200, { received: true }); // duplicate
    await Promise.all([webhook(completed), webhook(completed)]); // concurrent duplicates

    const res = await reservationOf(body.manage_token);
    expect(res.status).toBe('CONFIRMED');
    expect(res.payments).toHaveLength(1);
    expect(res.payments[0]!.status).toBe('SUCCEEDED');
    expect(res.payments[0]!.providerEventIds.sort()).toEqual(['evt_0', 'evt_1']);
    expect(await sys.outboxEvent.count({ where: { restaurantId: restaurant.id, type: 'reservation.confirmed.v1' } })).toBe(1);
    expect(await sys.outboxEvent.count({ where: { restaurantId: restaurant.id, type: 'payment.succeeded.v1' } })).toBe(1);
  });

  it('failure first, then success -> confirmed', async () => {
    await createRestaurant({ slug: 'p-retry' });
    const { body, sessionId } = await pendingBooking('p-retry');
    await webhook({ id: 'evt_a', type: 'payment_failed', sessionId }).expect(200);
    expect((await reservationOf(body.manage_token)).payments[0]!.status).toBe('FAILED');
    await webhook({ id: 'evt_b', type: 'checkout.session.completed', sessionId }).expect(200);
    const res = await reservationOf(body.manage_token);
    expect(res.status).toBe('CONFIRMED');
    expect(res.payments[0]!.status).toBe('SUCCEEDED');
  });

  it('wrong signature -> 400 and booking unchanged; unknown provider -> 404', async () => {
    await createRestaurant({ slug: 'p-sig' });
    const { body, sessionId } = await pendingBooking('p-sig');
    const event = { id: 'evt_x', type: 'checkout.session.completed', sessionId };
    const bad = await webhook(event, SimulatedPaymentProvider.sign(JSON.stringify(event), 'wrong_secret')).expect(400);
    expect(bad.body.error.code).toBe('WEBHOOK_SIGNATURE_INVALID');
    await webhook(event, 'garbage').expect(400);
    await http.post('/v1/webhooks/payments/simulated').set('Content-Type', 'application/json').send(JSON.stringify(event)).expect(400);
    const res = await reservationOf(body.manage_token);
    expect(res.status).toBe('PENDING_PAYMENT');
    expect(res.payments[0]!.status).toBe('REQUIRES_PAYMENT');
    expect(res.payments[0]!.providerEventIds).toEqual([]);
    await webhook(event).expect(200);
    await http.post('/v1/webhooks/payments/paypal').send({}).expect(404);
  });

  it('webhook for an unknown session is acknowledged and ignored', async () => {
    await webhook({ id: 'evt_u', type: 'checkout.session.completed', sessionId: 'cs_sim_unknown' }).expect(200, { received: true });
  });

  it('decline -> not confirmed, payment FAILED, redirect to cancel url', async () => {
    await createRestaurant({ slug: 'p-decline' });
    const { body, sessionId } = await pendingBooking('p-decline');
    const d = await http.post(`/v1/dev/sim/checkout/${sessionId}/decline`).expect(200);
    expect(d.body).toEqual({ status: 'DECLINED', redirect_url: 'http://localhost:3000/p-decline?payment=cancelled' });
    const res = await reservationOf(body.manage_token);
    expect(res.status).toBe('PENDING_PAYMENT');
    expect(res.payments[0]!.status).toBe('FAILED');
    await http.post(`/v1/dev/sim/checkout/${sessionId}/pay`).expect(422);
  });

  it('payment completing after the booking EXPIRED is refunded, booking not confirmed', async () => {
    const { restaurant } = await createRestaurant({ slug: 'p-late' });
    const { body, sessionId } = await pendingBooking('p-late');
    await sys.reservation.updateMany({ where: { manageToken: body.manage_token }, data: { status: 'EXPIRED' } });
    await sys.tableAllocation.updateMany({ where: { restaurantId: restaurant.id }, data: { active: false } });
    await http.post(`/v1/dev/sim/checkout/${sessionId}/pay`).expect(200);
    const res = await reservationOf(body.manage_token);
    expect(res.status).toBe('EXPIRED');
    expect(res.payments[0]).toMatchObject({ status: 'REFUNDED', refundedMinor: 6000 });
    expect(await sys.outboxEvent.count({ where: { restaurantId: restaurant.id, type: 'payment.refunded.v1' } })).toBe(1);
  });

  it('cancel after paying, before cutoff -> CANCELLED and full refund recorded', async () => {
    const { restaurant } = await createRestaurant({ slug: 'p-refund' });
    const { body, sessionId } = await pendingBooking('p-refund');
    await http.post(`/v1/dev/sim/checkout/${sessionId}/pay`).expect(200);
    const c = await http.post(`/v1/public/bookings/${body.manage_token}/cancel`).send({ reason: 'plans changed' }).expect(200);
    expect(c.body).toMatchObject({ status: 'CANCELLED', deposit: { amount_minor: 6000, status: 'REFUNDED' } });
    const res = await reservationOf(body.manage_token);
    expect(res.payments[0]).toMatchObject({ status: 'REFUNDED', refundedMinor: 6000 });
    const ev = await sys.outboxEvent.findFirstOrThrow({ where: { restaurantId: restaurant.id, type: 'payment.refunded.v1' } });
    expect(ev.payload).toMatchObject({ reservationId: res.id, paymentId: res.payments[0]!.id, amountMinor: 6000 });
    // Cancelling again does not refund twice.
    await http.post(`/v1/public/bookings/${body.manage_token}/cancel`).send({}).expect(200);
    expect(await sys.outboxEvent.count({ where: { restaurantId: restaurant.id, type: 'payment.refunded.v1' } })).toBe(1);
  });

  it('sim checkout: unknown session -> 404', async () => {
    await http.get('/v1/dev/sim/checkout/cs_sim_nope').expect(404);
  });
});
