import { Injectable } from '@nestjs/common';
import type { Prisma, Resource, ResourceHours, ResourceType } from '@prisma/client';
import type { z } from 'zod';
import type {
  createResourceSchema,
  createServiceSchema,
  patchResourceSchema,
  patchServiceSchema,
  resourceHoursSchema,
  serviceLinksSchema,
} from '@tanco/shared';
import { PrismaService, type Tx } from '../db/prisma.service';
import { Errors } from '../common/errors';
import { AuditService, type Actor } from '../core/audit.service';
import { rethrowDb, ServiceAvailabilityCache } from './booking.util';
import { UniversalContextService, type LoadedService } from './universal-context.service';

type ServiceIn = z.infer<typeof createServiceSchema>;
type ServicePatch = z.infer<typeof patchServiceSchema>;
type ResourceIn = z.infer<typeof createResourceSchema>;
type ResourcePatch = z.infer<typeof patchResourceSchema>;

export function adminServiceView(s: LoadedService) {
  const { links, restaurantId: _tenant, ...rest } = s;
  return {
    ...rest,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
    links: links
      .map((l) => ({ resourceId: l.resourceId, resourceName: l.resource.name, resourceType: l.resource.type, resourceActive: l.resource.active, role: l.role }))
      .sort((a, b) => a.role.localeCompare(b.role) || a.resourceName.localeCompare(b.resourceName)),
  };
}

export function adminResourceView(r: Resource & { hours: ResourceHours[] }) {
  const { restaurantId: _tenant, hours, ...rest } = r;
  return {
    ...rest,
    createdAt: r.createdAt.toISOString(),
    hours: hours
      .map((h) => ({ weekday: h.weekday, startTime: h.startTime, endTime: h.endTime }))
      .sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime)),
  };
}

/** Staff catalog: services (+ resource links, rates live in the schedule service) and resources (+ hours). */
@Injectable()
export class AdminCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: UniversalContextService,
    private readonly audit: AuditService,
    private readonly cache: ServiceAvailabilityCache,
  ) {}

  private tx<T>(restaurantId: string, fn: (tx: Tx) => Promise<T>) {
    return this.prisma.tenantTx(restaurantId, fn);
  }

  private async serviceOr404(tx: Tx, id: string) {
    const s = await this.ctx.loadService(tx, id);
    if (!s) throw Errors.notFound('Service');
    return s;
  }

  /* ---------- services ---------- */

  listServices(rid: string, q: { includeInactive?: boolean }) {
    return this.tx(rid, async (tx) => {
      const rows = await tx.service.findMany({
        where: { restaurantId: rid, ...(q.includeInactive ? {} : { active: true }) },
        include: { links: { include: { resource: { include: { hours: true } } } } },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });
      return { items: rows.map(adminServiceView) };
    });
  }

  getService(rid: string, id: string) {
    return this.tx(rid, async (tx) => adminServiceView(await this.serviceOr404(tx, id)));
  }

  createService(rid: string, input: ServiceIn, actor: Actor) {
    return this.tx(rid, async (tx) => {
      const s = await tx.service
        .create({ data: { restaurantId: rid, ...input, intakeFields: input.intakeFields as Prisma.InputJsonValue } })
        .catch((e) => rethrowDb(e, 'Service'));
      await this.audit.record(tx, rid, actor, 'service.created', 'Service', s.id, undefined, s);
      return adminServiceView(await this.serviceOr404(tx, s.id));
    });
  }

  updateService(rid: string, id: string, input: ServicePatch, actor: Actor) {
    return this.tx(rid, async (tx) => {
      const before = await this.serviceOr404(tx, id);
      const merged = { ...before, ...input };
      if (merged.paymentMode === 'DEPOSIT' && merged.depositMinor == null && merged.depositPercent == null)
        throw Errors.validation([{ path: 'depositMinor', message: 'A deposit needs depositMinor or depositPercent' }]);
      const data: Prisma.ServiceUncheckedUpdateInput = { ...input, revision: { increment: 1 } };
      if (input.intakeFields !== undefined) data.intakeFields = input.intakeFields as Prisma.InputJsonValue;
      await tx.service.update({ where: { id }, data }).catch((e) => rethrowDb(e, 'Service'));
      const after = await this.serviceOr404(tx, id);
      const { links: _l, ...plainBefore } = before;
      const { links: _a, ...plainAfter } = after;
      await this.audit.record(tx, rid, actor, 'service.updated', 'Service', id, plainBefore, plainAfter);
      this.cache.invalidate(rid);
      return adminServiceView(after);
    });
  }

  /** DELETE = deactivate (bookings keep their service). */
  deactivateService(rid: string, id: string, actor: Actor) {
    return this.updateService(rid, id, { active: false }, actor);
  }

  setServiceResources(rid: string, id: string, input: z.infer<typeof serviceLinksSchema>, actor: Actor) {
    return this.tx(rid, async (tx) => {
      const before = await this.serviceOr404(tx, id);
      const ids = [...new Set(input.links.map((l) => l.resourceId))];
      const found = ids.length ? await tx.resource.count({ where: { id: { in: ids } } }) : 0;
      if (found !== ids.length) throw Errors.notFound('Resource');
      await tx.serviceResource.deleteMany({ where: { serviceId: id } });
      if (input.links.length)
        await tx.serviceResource
          .createMany({ data: input.links.map((l) => ({ restaurantId: rid, serviceId: id, resourceId: l.resourceId, role: l.role })) })
          .catch((e) => rethrowDb(e, 'Resource'));
      await this.audit.record(tx, rid, actor, 'service.resources_set', 'Service', id,
        before.links.map((l) => ({ resourceId: l.resourceId, role: l.role })), input.links);
      this.cache.invalidate(rid);
      return adminServiceView(await this.serviceOr404(tx, id));
    });
  }

  /* ---------- resources ---------- */

  private async resourceOr404(tx: Tx, id: string) {
    const r = await tx.resource.findUnique({ where: { id }, include: { hours: true } });
    if (!r) throw Errors.notFound('Resource');
    return r;
  }

  /** A linked login must be a member of this tenant. */
  private async checkUser(tx: Tx, rid: string, userId: string | null | undefined) {
    if (!userId) return;
    const m = await tx.membership.findFirst({ where: { restaurantId: rid, userId }, select: { id: true } });
    if (!m) throw Errors.notFound('User');
  }

  listResources(rid: string, q: { type?: ResourceType; includeInactive?: boolean }) {
    return this.tx(rid, async (tx) => {
      const rows = await tx.resource.findMany({
        where: { restaurantId: rid, ...(q.type ? { type: q.type } : {}), ...(q.includeInactive ? {} : { active: true }) },
        include: { hours: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });
      return { items: rows.map(adminResourceView) };
    });
  }

  createResource(rid: string, input: ResourceIn, actor: Actor) {
    return this.tx(rid, async (tx) => {
      await this.checkUser(tx, rid, input.userId);
      const r = await tx.resource
        .create({ data: { restaurantId: rid, ...input, attributes: input.attributes as Prisma.InputJsonValue } })
        .catch((e) => rethrowDb(e, 'Resource'));
      await this.audit.record(tx, rid, actor, 'resource.created', 'Resource', r.id, undefined, r);
      return adminResourceView(await this.resourceOr404(tx, r.id));
    });
  }

  updateResource(rid: string, id: string, input: ResourcePatch, actor: Actor) {
    return this.tx(rid, async (tx) => {
      const before = await this.resourceOr404(tx, id);
      await this.checkUser(tx, rid, input.userId);
      const data: Prisma.ResourceUncheckedUpdateInput = { ...input };
      if (input.attributes !== undefined) data.attributes = input.attributes as Prisma.InputJsonValue;
      await tx.resource.update({ where: { id }, data }).catch((e) => rethrowDb(e, 'Resource'));
      const after = await this.resourceOr404(tx, id);
      await this.audit.record(tx, rid, actor, 'resource.updated', 'Resource', id, before, after);
      this.cache.invalidate(rid);
      return adminResourceView(after);
    });
  }

  deactivateResource(rid: string, id: string, actor: Actor) {
    return this.updateResource(rid, id, { active: false }, actor);
  }

  setResourceHours(rid: string, id: string, input: z.infer<typeof resourceHoursSchema>, actor: Actor) {
    return this.tx(rid, async (tx) => {
      const before = await this.resourceOr404(tx, id);
      await tx.resourceHours.deleteMany({ where: { resourceId: id } });
      if (input.hours.length) await tx.resourceHours.createMany({ data: input.hours.map((h) => ({ restaurantId: rid, resourceId: id, ...h })) });
      await this.audit.record(tx, rid, actor, 'resource.hours_set', 'Resource', id, before.hours.map((h) => ({ weekday: h.weekday, startTime: h.startTime, endTime: h.endTime })), input.hours);
      this.cache.invalidate(rid);
      return adminResourceView(await this.resourceOr404(tx, id));
    });
  }
}
