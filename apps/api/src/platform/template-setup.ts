import { Prisma } from '@prisma/client';
import { DateTime } from 'luxon';
import { createResourceSchema, createServiceSchema, TEMPLATE_RATE_DAYS, TEMPLATE_SESSION_DAYS, type IndustryTemplate } from '@tanco/shared';
import type { AllocationService } from '../core/allocation.service';

type Tx = Prisma.TransactionClient;

export interface TemplateSetupResult {
  industry: string;
  templateVersion: string;
  businessHours: number;
  resources: { id: string; name: string; type: string }[];
  services: { id: string; name: string; model: string }[];
  links: number;
  sessions: number;
  rateOverrides: number;
}

/**
 * Apply an industry template to a tenant inside the caller's transaction (RLS: app.restaurant_id must be set).
 * Creates business hours (ServicePeriod "Open"), resources + own hours, services (tenant currency) + links,
 * sessions for the next 28 days (instructor allocated through AllocationService, so the exclusion
 * constraint guards them) and weekend RateOverride rows. Used by POST /v1/admin/setup/industry and the seed.
 */
export async function applyIndustryTemplate(
  tx: Tx,
  allocations: Pick<AllocationService, 'allocateResources'>,
  args: { restaurantId: string; timeZone: string; currency: string; template: IndustryTemplate; now?: Date },
): Promise<TemplateSetupResult> {
  const { restaurantId: rid, timeZone: zone, currency, template: t } = args;
  const now = args.now ?? new Date();

  const periods = t.businessHours.flatMap((h) => h.weekdays.map((weekday) => ({ restaurantId: rid, name: 'Open', weekday, startTime: h.startTime, endTime: h.endTime })));
  if (periods.length) await tx.servicePeriod.createMany({ data: periods });

  const resources = await tx.resource.createManyAndReturn({
    data: t.resources.map((r, i) => {
      const p = createResourceSchema.parse(r.resource);
      return {
        restaurantId: rid,
        type: p.type,
        name: p.name,
        description: p.description ?? null,
        capacity: p.capacity,
        attributes: p.attributes as Prisma.InputJsonValue,
        color: p.color ?? null,
        sortOrder: r.resource.sortOrder ?? i,
      };
    }),
  });
  const resourceId = new Map(resources.map((r) => [r.name, r.id]));
  const idOf = (name: string) => {
    const id = resourceId.get(name);
    if (!id) throw new Error(`Template ${t.industry}: unknown resource ${name}`);
    return id;
  };
  const hours = t.resources.flatMap((r) =>
    (r.hours ?? []).flatMap((h) => h.weekdays.map((weekday) => ({ restaurantId: rid, resourceId: idOf(r.resource.name), weekday, startTime: h.startTime, endTime: h.endTime }))),
  );
  if (hours.length) await tx.resourceHours.createMany({ data: hours });

  const services: TemplateSetupResult['services'] = [];
  let links = 0;
  let sessions = 0;
  let rateOverrides = 0;
  const today = DateTime.fromJSDate(now).setZone(zone).startOf('day');

  for (const [i, s] of t.services.entries()) {
    const p = createServiceSchema.parse(s.service);
    const svc = await tx.service.create({
      data: {
        restaurantId: rid,
        ...p,
        currency,
        description: p.description ?? null,
        category: p.category ?? null,
        maxDurationMinutes: p.maxDurationMinutes ?? null,
        depositMinor: p.depositMinor ?? null,
        depositPercent: p.depositPercent ?? null,
        intakeFields: p.intakeFields as Prisma.InputJsonValue,
        sortOrder: s.service.sortOrder ?? i,
      },
    });
    services.push({ id: svc.id, name: svc.name, model: svc.model });

    if (s.links.length) {
      const r = await tx.serviceResource.createMany({
        data: s.links.map((l) => ({ restaurantId: rid, serviceId: svc.id, resourceId: idOf(l.resource), role: l.role })),
        skipDuplicates: true,
      });
      links += r.count;
    }

    for (const rule of s.sessions ?? []) {
      const instructor = rule.resource ? idOf(rule.resource) : null;
      for (let d = 0; d < TEMPLATE_SESSION_DAYS; d++) {
        const day = today.plus({ days: d });
        if (!rule.weekdays.includes(day.weekday)) continue;
        for (const time of rule.times) {
          const start = DateTime.fromISO(`${day.toISODate()}T${time}`, { zone });
          if (!start.isValid || start.toJSDate() <= now) continue;
          const end = start.plus({ minutes: svc.durationMinutes });
          const session = await tx.session.create({
            data: { restaurantId: rid, serviceId: svc.id, resourceId: instructor, startAt: start.toJSDate(), endAt: end.toJSDate(), capacity: rule.capacity, seriesId: `tpl-${svc.id}` },
          });
          if (instructor) await allocations.allocateResources(tx, rid, { sessionId: session.id }, [instructor], start.toJSDate(), end.toJSDate());
          sessions++;
        }
      }
    }

    for (const rule of s.rateRules ?? []) {
      const rows: { restaurantId: string; serviceId: string; date: string; priceMinor: number }[] = [];
      for (let d = 0; d < TEMPLATE_RATE_DAYS; d++) {
        const day = today.plus({ days: d });
        if (rule.weekdays.includes(day.weekday)) rows.push({ restaurantId: rid, serviceId: svc.id, date: day.toISODate()!, priceMinor: rule.priceMinor });
      }
      if (rows.length) rateOverrides += (await tx.rateOverride.createMany({ data: rows, skipDuplicates: true })).count;
    }
  }

  const templateVersion = `${t.industry}.${t.version}`;
  await tx.restaurant.update({ where: { id: rid }, data: { industry: t.industry, templateVersion } });
  return {
    industry: t.industry,
    templateVersion,
    businessHours: periods.length,
    resources: resources.map((r) => ({ id: r.id, name: r.name, type: r.type })),
    services,
    links,
    sessions,
    rateOverrides,
  };
}
