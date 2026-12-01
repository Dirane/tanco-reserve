import './helpers/env';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/db/prisma.service';
import { AllocationService } from '../src/core/allocation.service';
import { isExclusionViolation } from '../src/db/pg-errors';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurantTenant } from './helpers/fixtures';

const prisma = new PrismaService();
const alloc = new AllocationService();

async function reservation(rid: string, start: Date, end: Date) {
  return prisma.tenantTx(rid, (tx) =>
    tx.reservation.create({
      data: { tenantId: rid, partySize: 2, startAt: start, endAt: end, status: 'CONFIRMED', manageToken: Math.random().toString(36) },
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
    const { tenant } = await createRestaurantTenant();
    const table = await prisma.tenantTx(tenant.id, (tx) => tx.diningTable.findFirstOrThrow());
    const s = new Date('2030-01-01T19:00:00Z');
    const e = new Date('2030-01-01T20:30:00Z');
    const r1 = await reservation(tenant.id, s, e);
    const r2 = await reservation(tenant.id, new Date('2030-01-01T20:00:00Z'), new Date('2030-01-01T21:00:00Z'));
    await prisma.tenantTx(tenant.id, (tx) => alloc.allocate(tx, tenant.id, r1.id, table.id, s, e));
    const err = await prisma
      .tenantTx(tenant.id, (tx) =>
        alloc.allocate(tx, tenant.id, r2.id, table.id, new Date('2030-01-01T20:00:00Z'), new Date('2030-01-01T21:00:00Z')),
      )
      .catch((x) => x);
    expect(isExclusionViolation(err)).toBe(true);
  });

  it('allows back-to-back bookings and re-use after release', async () => {
    const { tenant } = await createRestaurantTenant();
    const table = await prisma.tenantTx(tenant.id, (tx) => tx.diningTable.findFirstOrThrow());
    const a = await reservation(tenant.id, new Date('2030-01-01T19:00:00Z'), new Date('2030-01-01T20:30:00Z'));
    const b = await reservation(tenant.id, new Date('2030-01-01T20:30:00Z'), new Date('2030-01-01T22:00:00Z'));
    await prisma.tenantTx(tenant.id, async (tx) => {
      await alloc.allocate(tx, tenant.id, a.id, table.id, a.startAt, a.endAt);
      await alloc.allocate(tx, tenant.id, b.id, table.id, b.startAt, b.endAt);
      await alloc.release(tx, a.id);
      await alloc.allocate(tx, tenant.id, a.id, table.id, a.startAt, a.endAt);
    });
    const busy = await prisma.tenantTx(tenant.id, (tx) => alloc.busy(tx, new Date('2030-01-01T00:00:00Z'), new Date('2030-01-02T00:00:00Z')));
    expect(busy).toHaveLength(2);
  });

  it('row-level security hides tenant B from tenant A', async () => {
    const a = await createRestaurantTenant();
    const b = await createRestaurantTenant();
    await reservation(b.tenant.id, new Date('2030-01-01T19:00:00Z'), new Date('2030-01-01T20:00:00Z'));
    const seenByA = await prisma.tenantTx(a.tenant.id, (tx) => tx.reservation.findMany());
    expect(seenByA).toHaveLength(0);
    const seenByB = await prisma.tenantTx(b.tenant.id, (tx) => tx.reservation.findMany());
    expect(seenByB).toHaveLength(1);
  });

  it('without a tenant set, the app role sees nothing and cannot write', async () => {
    const { tenant } = await createRestaurantTenant();
    expect(await prisma.app.diningTable.count()).toBe(0);
    const err = await prisma.app.area
      .create({ data: { tenantId: tenant.id, name: 'Sneaky' } })
      .catch((x) => x);
    expect(String(err)).toMatch(/row-level security/i);
  });

  it('cannot write a row for another tenant inside a tenant transaction', async () => {
    const a = await createRestaurantTenant();
    const b = await createRestaurantTenant();
    const err = await prisma
      .tenantTx(a.tenant.id, (tx) => tx.area.create({ data: { tenantId: b.tenant.id, name: 'X' } }))
      .catch((x) => x);
    expect(String(err)).toMatch(/row-level security/i);
  });
});
