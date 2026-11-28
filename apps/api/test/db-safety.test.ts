import './helpers/env';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/db/prisma.service';
import { AllocationService } from '../src/core/allocation.service';
import { isExclusionViolation } from '../src/db/pg-errors';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurant } from './helpers/fixtures';

const prisma = new PrismaService();
const alloc = new AllocationService();

async function reservation(rid: string, start: Date, end: Date) {
  return prisma.tenantTx(rid, (tx) =>
    tx.reservation.create({
      data: { restaurantId: rid, partySize: 2, startAt: start, endAt: end, status: 'CONFIRMED', manageToken: Math.random().toString(36) },
    }),
  );
}

describe('database safety rules', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.onModuleDestroy();
    await ownerDb.$disconnect();
  });

  it('rejects two overlapping active allocations for one table (23P01)', async () => {
    const { restaurant } = await createRestaurant();
    const table = await prisma.tenantTx(restaurant.id, (tx) => tx.diningTable.findFirstOrThrow());
    const s = new Date('2030-01-01T19:00:00Z');
    const e = new Date('2030-01-01T20:30:00Z');
    const r1 = await reservation(restaurant.id, s, e);
    const r2 = await reservation(restaurant.id, new Date('2030-01-01T20:00:00Z'), new Date('2030-01-01T21:00:00Z'));
    await prisma.tenantTx(restaurant.id, (tx) => alloc.allocate(tx, restaurant.id, r1.id, table.id, s, e));
    const err = await prisma
      .tenantTx(restaurant.id, (tx) =>
        alloc.allocate(tx, restaurant.id, r2.id, table.id, new Date('2030-01-01T20:00:00Z'), new Date('2030-01-01T21:00:00Z')),
      )
      .catch((x) => x);
    expect(isExclusionViolation(err)).toBe(true);
  });

  it('allows back-to-back bookings and re-use after release', async () => {
    const { restaurant } = await createRestaurant();
    const table = await prisma.tenantTx(restaurant.id, (tx) => tx.diningTable.findFirstOrThrow());
    const a = await reservation(restaurant.id, new Date('2030-01-01T19:00:00Z'), new Date('2030-01-01T20:30:00Z'));
    const b = await reservation(restaurant.id, new Date('2030-01-01T20:30:00Z'), new Date('2030-01-01T22:00:00Z'));
    await prisma.tenantTx(restaurant.id, async (tx) => {
      await alloc.allocate(tx, restaurant.id, a.id, table.id, a.startAt, a.endAt);
      await alloc.allocate(tx, restaurant.id, b.id, table.id, b.startAt, b.endAt);
      await alloc.release(tx, a.id);
      await alloc.allocate(tx, restaurant.id, a.id, table.id, a.startAt, a.endAt);
    });
    const busy = await prisma.tenantTx(restaurant.id, (tx) => alloc.busy(tx, new Date('2030-01-01T00:00:00Z'), new Date('2030-01-02T00:00:00Z')));
    expect(busy).toHaveLength(2);
  });

  it('row-level security hides restaurant B from restaurant A', async () => {
    const a = await createRestaurant();
    const b = await createRestaurant();
    await reservation(b.restaurant.id, new Date('2030-01-01T19:00:00Z'), new Date('2030-01-01T20:00:00Z'));
    const seenByA = await prisma.tenantTx(a.restaurant.id, (tx) => tx.reservation.findMany());
    expect(seenByA).toHaveLength(0);
    const seenByB = await prisma.tenantTx(b.restaurant.id, (tx) => tx.reservation.findMany());
    expect(seenByB).toHaveLength(1);
  });

  it('without a tenant set, the app role sees nothing and cannot write', async () => {
    const { restaurant } = await createRestaurant();
    expect(await prisma.app.diningTable.count()).toBe(0);
    const err = await prisma.app.area
      .create({ data: { restaurantId: restaurant.id, name: 'Sneaky' } })
      .catch((x) => x);
    expect(String(err)).toMatch(/row-level security/i);
  });

  it('cannot write a row for another restaurant inside a tenant transaction', async () => {
    const a = await createRestaurant();
    const b = await createRestaurant();
    const err = await prisma
      .tenantTx(a.restaurant.id, (tx) => tx.area.create({ data: { restaurantId: b.restaurant.id, name: 'X' } }))
      .catch((x) => x);
    expect(String(err)).toMatch(/row-level security/i);
  });
});
