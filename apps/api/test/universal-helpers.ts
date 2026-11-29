/** Fixtures for the universal booking tests (not a test file itself). */
import './helpers/env';
import bcrypt from 'bcryptjs';
import { DateTime } from 'luxon';
import { Prisma, PrismaClient, type BookingModel } from '@prisma/client';
import { ownerDb } from './helpers/db';

/** BYPASSRLS client (tanco_worker) for assertions across tenants. */
export const sys = new PrismaClient({ datasourceUrl: process.env.SYSTEM_DATABASE_URL });

export const asTenant = <T>(rid: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
  ownerDb.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.restaurant_id', ${rid}, true)`;
    return fn(tx);
  });

export const ZONE = 'America/Chicago';

/**
 * A LIVE non-restaurant tenant: business hours every day (default 09:00-17:00), no tables or
 * booking rules, users owner/manager/host@<slug>.test (password "password123").
 */
export async function createTenant(opts: { slug?: string; industry?: string; zone?: string; open?: string; close?: string; status?: 'LIVE' | 'DRAFT' } = {}) {
  const slug = opts.slug ?? `u-${Math.random().toString(36).slice(2, 8)}`;
  const restaurant = await ownerDb.restaurant.create({
    data: {
      slug,
      name: `Biz ${slug}`,
      address: '1 Main St, Chicago, IL',
      phone: '+1 312 555 0199',
      email: `${slug}@example.com`,
      timeZone: opts.zone ?? ZONE,
      status: opts.status ?? 'LIVE',
      industry: opts.industry ?? 'salon',
      publicKey: `pk_test_${slug}`,
      allowedOrigins: ['https://partner.example.com'],
    },
  });
  const rid = restaurant.id;
  const hash = await bcrypt.hash('password123', 4);
  const users = await asTenant(rid, async (tx) => {
    for (let weekday = 1; weekday <= 7; weekday++)
      await tx.servicePeriod.create({ data: { restaurantId: rid, name: 'Open', weekday, startTime: opts.open ?? '09:00', endTime: opts.close ?? '17:00' } });
    const out = {} as Record<'OWNER' | 'MANAGER' | 'HOST', { id: string; email: string }>;
    for (const role of ['OWNER', 'MANAGER', 'HOST'] as const) {
      const email = `${role.toLowerCase()}@${slug}.test`;
      const u = await tx.user.create({ data: { email, name: `${role} ${slug}`, passwordHash: hash } });
      await tx.membership.create({ data: { restaurantId: rid, userId: u.id, role } });
      out[role] = { id: u.id, email };
    }
    return out;
  });
  return { restaurant, users, slug };
}

export async function addResource(rid: string, data: { name: string; type?: Prisma.ResourceCreateInput['type']; capacity?: number; hours?: { weekday: number; startTime: string; endTime: string }[] }) {
  return asTenant(rid, async (tx) => {
    const r = await tx.resource.create({ data: { restaurantId: rid, name: data.name, type: data.type ?? 'STAFF', capacity: data.capacity ?? 1 } });
    for (const h of data.hours ?? []) await tx.resourceHours.create({ data: { restaurantId: rid, resourceId: r.id, ...h } });
    return r;
  });
}

export async function addService(
  rid: string,
  model: BookingModel,
  data: Partial<Omit<Prisma.ServiceUncheckedCreateInput, 'restaurantId' | 'model'>> & { name: string },
  links: { resourceId: string; role?: string }[] = [],
) {
  return asTenant(rid, async (tx) => {
    const s = await tx.service.create({ data: { restaurantId: rid, model, minNoticeMinutes: 0, ...data } });
    for (const l of links) await tx.serviceResource.create({ data: { restaurantId: rid, serviceId: s.id, resourceId: l.resourceId, role: l.role ?? 'primary' } });
    return s;
  });
}

export async function addSession(rid: string, serviceId: string, startAt: string, opts: { capacity?: number; minutes?: number; resourceId?: string } = {}) {
  return asTenant(rid, (tx) =>
    tx.session.create({
      data: {
        restaurantId: rid,
        serviceId,
        startAt: new Date(startAt),
        endAt: new Date(Date.parse(startAt) + (opts.minutes ?? 60) * 60_000),
        capacity: opts.capacity ?? 10,
        resourceId: opts.resourceId ?? null,
      },
    }),
  );
}

export const localDate = (days: number, zone = ZONE) => DateTime.now().setZone(zone).plus({ days }).toISODate()!;
export const at = (date: string, hhmm: string, zone = ZONE) => DateTime.fromISO(`${date}T${hhmm}`, { zone }).toUTC().toISO()!;

export const guest = { name: 'Ana Customer', email: 'ana@example.com', phone: '+13125550100', sms_consent: true };
export const confirmBody = (hold_token: string, extra: Record<string, unknown> = {}) => ({
  hold_token,
  guest,
  policy_accepted: true,
  consent_version: '2026-11-v1',
  ...extra,
});

/** Active resource allocations per reservation id. */
export async function allocationsByReservation(rid: string) {
  const rows = await sys.$queryRaw<{ reservationId: string; n: number }[]>`
    SELECT "reservationId", count(*)::int AS n FROM "ResourceAllocation"
     WHERE "restaurantId" = ${rid} AND active AND "reservationId" IS NOT NULL GROUP BY "reservationId"`;
  return new Map(rows.map((r) => [r.reservationId, r.n]));
}
