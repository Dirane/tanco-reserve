/**
 * Demo data: "Bella Trattoria" (LIVE, Chicago, 14 tables, lunch + dinner) and a few bookings.
 * Logins (password demo1234): owner@demo.tanco, manager@demo.tanco, host@demo.tanco
 * Run: pnpm db:seed  (idempotent: replaces the demo restaurant)
 */
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { DateTime } from 'luxon';
import { generateTables, restaurantTemplateV1, turnMinutesFor } from '@tanco/shared';

const db = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
const token = () => randomBytes(24).toString('base64url');
const ZONE = 'America/Chicago';

async function main() {
  await db.restaurant.deleteMany({ where: { slug: { in: ['bella-trattoria', 'sushi-kaze'] } } });
  const hash = await bcrypt.hash('demo1234', 10);

  for (const def of [
    { slug: 'bella-trattoria', name: 'Bella Trattoria', tables: 14, status: 'LIVE' as const, prefix: '' },
    { slug: 'sushi-kaze', name: 'Sushi Kaze', tables: 10, status: 'DRAFT' as const, prefix: 'sushi.' },
  ]) {
    const r = await db.restaurant.create({
      data: {
        slug: def.slug,
        name: def.name,
        description: def.slug === 'bella-trattoria' ? 'Neighbourhood Italian: fresh pasta, wood-fired pizza and a long wine list.' : 'Omakase and small plates.',
        address: def.slug === 'bella-trattoria' ? '1450 W Randolph St, Chicago, IL 60607' : '220 N Halsted St, Chicago, IL 60661',
        phone: '+1 312 555 0142',
        email: `hello@${def.slug}.example`,
        timeZone: ZONE,
        status: def.status,
        templateVersion: 'v1',
        publicKey: `pk_demo_${def.slug.replace(/-/g, '_')}`,
        allowedOrigins: ['http://localhost:3000', 'http://localhost:5555'],
        accentColor: def.slug === 'bella-trattoria' ? '#B4532A' : '#1E3A5F',
      },
    });

    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.restaurant_id', ${r.id}, true)`;
      const areas: Record<string, string> = {};
      for (const [i, name] of restaurantTemplateV1.areas.entries())
        areas[name] = (await tx.area.create({ data: { restaurantId: r.id, name, sortOrder: i } })).id;
      const tables = [];
      for (const t of generateTables(def.tables))
        tables.push(await tx.diningTable.create({ data: { restaurantId: r.id, areaId: areas[t.area]!, name: t.name, minSeats: t.minSeats, maxSeats: t.maxSeats } }));
      for (const p of restaurantTemplateV1.servicePeriods)
        for (const weekday of p.weekdays)
          await tx.servicePeriod.create({ data: { restaurantId: r.id, name: p.name, weekday, startTime: p.start, endTime: p.end } });
      const rules = restaurantTemplateV1.rules;
      await tx.bookingRules.create({
        data: {
          restaurantId: r.id,
          slotMinutes: rules.slotMinutes,
          maxDaysAhead: rules.maxDaysAhead,
          minNoticeMinutes: 60,
          minParty: rules.minParty,
          maxParty: rules.maxParty,
          cancelCutoffMinutes: rules.cancelCutoffMinutes,
          depositFromPartySize: rules.depositFromPartySize,
          depositPerGuestMinor: rules.depositPerGuestMinor,
          currency: rules.currency,
          turnTimes: rules.turnTimes,
        },
      });

      for (const role of ['OWNER', 'MANAGER', 'HOST'] as const) {
        const email = `${def.prefix}${role.toLowerCase()}@demo.tanco`;
        const user = await tx.user.upsert({
          where: { email },
          update: {},
          create: { email, name: `${role[0]}${role.slice(1).toLowerCase()} ${def.name.split(' ')[0]}`, passwordHash: hash, mfaEnabled: role === 'OWNER' },
        });
        await tx.membership.create({ data: { restaurantId: r.id, userId: user.id, role } });
      }

      if (def.slug !== 'bella-trattoria') return;
      // Sample bookings tomorrow evening.
      const day = DateTime.now().setZone(ZONE).plus({ days: 1 }).toISODate()!;
      const sample = [
        { name: 'Maria Rossi', email: 'maria@example.com', party: 2, time: '18:30', status: 'CONFIRMED' as const },
        { name: 'James Chen', email: 'james@example.com', party: 4, time: '19:00', status: 'CONFIRMED' as const },
        { name: 'Aisha Bello', email: 'aisha@example.com', party: 3, time: '19:30', status: 'CONFIRMED' as const },
        { name: 'Tom Walker', email: 'tom@example.com', party: 6, time: '20:00', status: 'CONFIRMED' as const },
        { name: 'Sofia Garcia', email: 'sofia@example.com', party: 2, time: '20:15', status: 'CANCELLED' as const },
      ];
      const used = new Set<string>();
      for (const s of sample) {
        const guest = await tx.guest.create({ data: { restaurantId: r.id, name: s.name, email: s.email, visitCount: Math.floor(Math.random() * 5) } });
        const start = DateTime.fromISO(`${day}T${s.time}`, { zone: ZONE });
        const end = start.plus({ minutes: turnMinutesFor(s.party, rules.turnTimes) });
        const table = tables
          .filter((t) => t.minSeats <= s.party && s.party <= t.maxSeats && !used.has(t.id))
          .sort((a, b) => a.maxSeats - b.maxSeats)[0]!;
        const res = await tx.reservation.create({
          data: {
            restaurantId: r.id, guestId: guest.id, tableId: table.id, areaId: table.areaId, partySize: s.party,
            startAt: start.toJSDate(), endAt: end.toJSDate(), status: s.status, source: 'WIDGET',
            manageToken: token(), consentVersion: '2026-11-v1',
            cancelledAt: s.status === 'CANCELLED' ? new Date() : null,
          },
        });
        if (s.status !== 'CANCELLED') {
          used.add(table.id);
          await tx.$executeRaw`INSERT INTO "TableAllocation" ("id","restaurantId","reservationId","tableId","period","active")
            VALUES (gen_random_uuid()::text, ${r.id}, ${res.id}, ${table.id}, tstzrange(${start.toJSDate()}::timestamptz, ${end.toJSDate()}::timestamptz, '[)'), true)`;
        }
      }
    });
    console.log(`Seeded ${def.name} (${def.status}) -> http://localhost:3000/${def.slug}`);
  }
  console.log('Logins: owner@demo.tanco / manager@demo.tanco / host@demo.tanco  (password: demo1234)');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
