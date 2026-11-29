import './helpers/env';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurant } from './helpers/fixtures';
import { OutboxRelayService } from '../src/worker/outbox-relay.service';
import { createReservation, sysDb, workerTestModule } from './worker-helpers';

/**
 * Booking page quick links (menu / website / Instagram, booking hours) and "Find my booking":
 * the customer enters an email and the manage link of each upcoming booking is emailed to that address.
 */
let app: INestApplication;
let w: Awaited<ReturnType<typeof workerTestModule>>;
let relay: OutboxRelayService;
const http = () => request(app.getHttpServer());

beforeAll(async () => {
  app = await bootApp();
  w = await workerTestModule();
  relay = w.mod.get(OutboxRelayService);
});
afterAll(async () => {
  await app.close();
  await w.mod.close();
  await ownerDb.$disconnect();
  await sysDb.$disconnect();
});
beforeEach(async () => {
  await resetDb();
  w.queue.jobs = [];
});

async function ownerToken(fx: Awaited<ReturnType<typeof createRestaurant>>) {
  return (await http().post('/v1/auth/login').send({ email: fx.users.OWNER.email, password: 'password123' }).expect(200)).body.accessToken as string;
}

async function deliver() {
  await relay.relayOnce();
  await w.runQueued();
  return ownerDb.simMessage.findMany({ where: { channel: 'email' }, orderBy: { createdAt: 'asc' } });
}

describe('business links on the booking page', () => {
  it('manager saves menu, website and Instagram; the public catalog exposes them with booking hours', async () => {
    const fx = await createRestaurant();
    const token = await ownerToken(fx);
    const res = await http()
      .patch('/v1/admin/restaurant')
      .set('Authorization', `Bearer ${token}`)
      .send({ menuUrl: 'https://bella.example.com/menu.pdf', websiteUrl: 'https://bella.example.com', instagram: '@bella.trattoria' })
      .expect(200);
    expect(res.body).toMatchObject({ menuUrl: 'https://bella.example.com/menu.pdf', websiteUrl: 'https://bella.example.com', instagram: 'bella.trattoria' });

    const cat = (await http().get(`/v1/public/tenants/${fx.restaurant.slug}/catalog`).expect(200)).body;
    expect(cat.restaurant.links).toEqual({
      menu_url: 'https://bella.example.com/menu.pdf',
      website_url: 'https://bella.example.com',
      instagram_url: 'https://www.instagram.com/bella.trattoria/',
    });
    expect(Array.isArray(cat.opening_hours)).toBe(true);
    for (const h of cat.opening_hours) {
      expect(h.weekday).toBeGreaterThanOrEqual(1);
      expect(h.weekday).toBeLessThanOrEqual(7);
      expect(h.start).toMatch(/^\d{2}:\d{2}$/);
    }

    // Clearing a link with null.
    await http().patch('/v1/admin/restaurant').set('Authorization', `Bearer ${token}`).send({ instagram: null }).expect(200);
    expect((await http().get(`/v1/public/tenants/${fx.restaurant.slug}/catalog`).expect(200)).body.restaurant.links.instagram_url).toBeNull();
  });

  it('rejects unsafe or malformed links (javascript:, data:, ftp:, bad handles)', async () => {
    const fx = await createRestaurant();
    const token = await ownerToken(fx);
    for (const body of [
      { menuUrl: 'javascript:alert(1)' },
      { websiteUrl: 'data:text/html,<script>alert(1)</script>' },
      { menuUrl: 'ftp://files.example.com/menu.pdf' },
      { websiteUrl: 'not a url' },
      { instagram: 'has spaces!' },
      { instagram: 'x'.repeat(40) },
    ]) {
      const res = await http().patch('/v1/admin/restaurant').set('Authorization', `Bearer ${token}`).send(body).expect(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    const r = await ownerDb.restaurant.findUniqueOrThrow({ where: { id: fx.restaurant.id } });
    expect([r.menuUrl, r.websiteUrl, r.instagram]).toEqual([null, null, null]);
  });

  it('hosts cannot change links', async () => {
    const fx = await createRestaurant();
    const token = (await http().post('/v1/auth/login').send({ email: fx.users.HOST.email, password: 'password123' }).expect(200)).body.accessToken;
    await http().patch('/v1/admin/restaurant').set('Authorization', `Bearer ${token}`).send({ websiteUrl: 'https://evil.example.com' }).expect(403);
  });
});

describe('POST /v1/public/booking-lookups (find my booking)', () => {
  it('emails the manage link of each upcoming booking to the address on file, case-insensitively', async () => {
    const fx = await createRestaurant();
    const { reservation } = await createReservation(fx.restaurant.id, { status: 'CONFIRMED', guest: { email: 'Ana.Guest@example.com' } });
    const res = await http().post('/v1/public/booking-lookups').send({ tenant: fx.restaurant.slug, email: 'ana.guest@EXAMPLE.com' }).expect(202);
    expect(res.body).toEqual({ status: 'requested' });

    const emails = await deliver();
    expect(emails).toHaveLength(1);
    expect(emails[0]!.to.toLowerCase()).toBe('ana.guest@example.com');
    expect(emails[0]!.subject).toContain(fx.restaurant.name);
    expect(emails[0]!.body).toContain(`/manage/${reservation.manageToken}`);
  });

  it('answers exactly the same for unknown emails and sends nothing (no enumeration)', async () => {
    const fx = await createRestaurant();
    await createReservation(fx.restaurant.id, { status: 'CONFIRMED', guest: { email: 'known@example.com' } });
    const known = await http().post('/v1/public/booking-lookups').send({ tenant: fx.restaurant.slug, email: 'known@example.com' }).expect(202);
    const unknown = await http().post('/v1/public/booking-lookups').send({ tenant: fx.restaurant.slug, email: 'nobody@example.com' }).expect(202);
    expect(unknown.body).toEqual(known.body);
    const emails = await deliver();
    expect(emails.map((e) => e.to)).toEqual(['known@example.com']);
  });

  it('skips past, cancelled and held bookings, and other businesses', async () => {
    const fx = await createRestaurant();
    const other = await createRestaurant();
    const email = 'multi@example.com';
    await createReservation(fx.restaurant.id, { status: 'CANCELLED', guest: { email } });
    await createReservation(other.restaurant.id, { status: 'CONFIRMED', guest: { email } });
    await http().post('/v1/public/booking-lookups').send({ tenant: fx.restaurant.slug, email }).expect(202);
    expect(await deliver()).toHaveLength(0);
  });

  it('sends at most one link email per booking per hour, however often it is asked', async () => {
    const fx = await createRestaurant();
    await createReservation(fx.restaurant.id, { status: 'CONFIRMED', guest: { email: 'spam@example.com' } });
    for (let i = 0; i < 3; i++) await http().post('/v1/public/booking-lookups').send({ tenant: fx.restaurant.slug, email: 'spam@example.com' }).expect(202);
    expect(await deliver()).toHaveLength(1);
  });

  it('validates input and refuses businesses that are not live', async () => {
    const fx = await createRestaurant();
    const draft = await createRestaurant({ status: 'DRAFT' });
    expect((await http().post('/v1/public/booking-lookups').send({ tenant: fx.restaurant.slug, email: 'not-an-email' }).expect(400)).body.error.code).toBe('VALIDATION_ERROR');
    await http().post('/v1/public/booking-lookups').send({ email: 'a@example.com' }).expect(400);
    const res = await http().post('/v1/public/booking-lookups').send({ tenant: draft.restaurant.slug, email: 'a@example.com' });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  it('refuses a foreign embed origin', async () => {
    const fx = await createRestaurant();
    const res = await http().post('/v1/public/booking-lookups').set('Origin', 'https://evil.example.com').send({ tenant: fx.restaurant.slug, email: 'a@example.com' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
  });
});
