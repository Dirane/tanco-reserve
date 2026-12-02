import { describe, expect, it } from 'vitest';
import {
  createResourceSchema,
  createServiceSchema,
  INDUSTRIES,
  INDUSTRY_TEMPLATES,
  industryTemplateSummaries,
  resourceHoursSchema,
  signupSchema,
  slugify,
  templateModels,
} from '../src';

describe('industry templates v1', () => {
  it('has a template for every industry', () => {
    expect(Object.keys(INDUSTRY_TEMPLATES).sort()).toEqual([...INDUSTRIES].sort());
    for (const k of INDUSTRIES) expect(INDUSTRY_TEMPLATES[k].industry).toBe(k);
  });

  it('restaurant points to the table template', () => {
    expect(INDUSTRY_TEMPLATES.restaurant.tableTemplate).toBe('restaurant.v1');
    expect(templateModels(INDUSTRY_TEMPLATES.restaurant)).toEqual(['TABLE_PARTY']);
  });

  for (const key of INDUSTRIES.filter((i) => i !== 'restaurant')) {
    it(`${key}: every service and resource parses with the shared schemas and links are consistent`, () => {
      const t = INDUSTRY_TEMPLATES[key];
      expect(t.version).toBe('v1');
      expect(t.services.length).toBeGreaterThan(0);
      expect(t.resources.length).toBeGreaterThan(0);
      expect(t.businessHours.length).toBeGreaterThan(0);

      const names = new Set<string>();
      for (const r of t.resources) {
        const parsed = createResourceSchema.safeParse(r.resource);
        expect(parsed.success, `${key}/${r.resource.name}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true);
        expect(names.has(r.resource.name), `duplicate resource ${r.resource.name}`).toBe(false);
        names.add(r.resource.name);
        if (r.hours) {
          const hours = r.hours.flatMap((h) => h.weekdays.map((weekday) => ({ weekday, startTime: h.startTime, endTime: h.endTime })));
          expect(resourceHoursSchema.safeParse({ hours }).success).toBe(true);
        }
      }
      const hours = t.businessHours.flatMap((h) => h.weekdays.map((weekday) => ({ weekday, startTime: h.startTime, endTime: h.endTime })));
      expect(resourceHoursSchema.safeParse({ hours }).success).toBe(true);

      const serviceNames = new Set<string>();
      for (const s of t.services) {
        const parsed = createServiceSchema.safeParse(s.service);
        expect(parsed.success, `${key}/${s.service.name}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true);
        expect(serviceNames.has(s.service.name)).toBe(false);
        serviceNames.add(s.service.name);
        for (const l of s.links) {
          expect(names.has(l.resource), `${s.service.name} links unknown resource ${l.resource}`).toBe(true);
          expect(l.role).toMatch(/^[a-z][a-z0-9_]{0,29}$/);
        }
        if (s.service.model === 'CAPACITY_SESSION') {
          expect(s.sessions?.length, `${s.service.name} needs a session rule`).toBeGreaterThan(0);
          for (const r of s.sessions!) {
            expect(r.capacity).toBeGreaterThan(0);
            expect(r.capacity).toBeLessThanOrEqual(500);
            for (const tm of r.times) expect(tm).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
            for (const w of r.weekdays) expect(w >= 1 && w <= 7).toBe(true);
            if (r.resource) expect(names.has(r.resource)).toBe(true);
          }
        } else {
          expect(s.sessions).toBeUndefined();
          expect(s.links.length, `${s.service.name} needs resources`).toBeGreaterThan(0);
        }
        if (s.rateRules) expect(s.service.model).toBe('NIGHTLY_STAY');
      }
    });
  }

  it('session rules never double-book an instructor within a template', () => {
    for (const t of Object.values(INDUSTRY_TEMPLATES)) {
      const slots: { res: string; weekday: number; from: number; to: number }[] = [];
      for (const s of t.services)
        for (const r of s.sessions ?? [])
          for (const weekday of r.weekdays)
            for (const tm of r.times) {
              const [h, m] = tm.split(':').map(Number) as [number, number];
              const from = h * 60 + m;
              if (r.resource) slots.push({ res: r.resource, weekday, from, to: from + s.service.durationMinutes });
            }
      for (const a of slots)
        for (const b of slots)
          if (a !== b && a.res === b.res && a.weekday === b.weekday) expect(a.to <= b.from || b.to <= a.from, `${t.industry}: ${a.res} overlaps`).toBe(true);
    }
  });

  it('special rules from the spec are present', () => {
    const svc = (k: keyof typeof INDUSTRY_TEMPLATES, name: string) => INDUSTRY_TEMPLATES[k].services.find((s) => s.service.name === name)!.service;
    expect(svc('salon', 'Colour & highlights')).toMatchObject({ paymentMode: 'DEPOSIT', depositMinor: 3000 });
    expect(svc('medical', 'New patient exam').requiresApproval).toBe(true);
    expect(svc('medical', 'General check-up').intakeFields?.map((f) => f.key)).toEqual(['new_patient']);
    expect(svc('auto', 'Express exterior wash').intakeFields?.find((f) => f.key === 'vehicle_plate')?.required).toBe(true);
    expect(svc('hotel', 'Deluxe King')).toMatchObject({ model: 'NIGHTLY_STAY', priceUnit: 'PER_NIGHT', paymentMode: 'DEPOSIT', depositPercent: 20 });
    expect(svc('rental', 'City bike rental')).toMatchObject({ model: 'RESOURCE_WINDOW', priceUnit: 'PER_UNIT_TIME', durationMinutes: 60, maxDurationMinutes: 480 });
    expect(svc('events', 'Rooftop Terrace hire').requiresApproval).toBe(true);
    expect(svc('real_estate', 'Viewing: Apartment 4B').requiresApproval).toBe(true);
    expect(svc('government', 'Visa interview').requiresApproval).toBe(true);
    expect(templateModels(INDUSTRY_TEMPLATES.fitness)).toEqual(['CAPACITY_SESSION', 'TIME_SLOT']);
  });

  it('medical template has no clinical intake fields', () => {
    const keys = INDUSTRY_TEMPLATES.medical.services.flatMap((s) => (s.service.intakeFields ?? []).map((f) => `${f.key} ${f.label}`.toLowerCase()));
    for (const k of keys) expect(k).not.toMatch(/symptom|diagnos|medication|allerg|condition|history/);
  });

  it('summaries list all industries', () => {
    const s = industryTemplateSummaries();
    expect(s.map((x) => x.industry)).toEqual([...INDUSTRIES]);
    expect(s.find((x) => x.industry === 'fitness')!.services[0]!.sessionsPerWeek).toBe(5);
  });
});

describe('onboarding helpers', () => {
  it('slugify', () => {
    expect(slugify('Luxe Hair & Co.')).toBe('luxe-hair-and-co');
    expect(slugify('Café Zürich')).toBe('cafe-zurich');
    expect(slugify('!!!')).toBe('business');
    expect(slugify('Dashboard')).toBe('dashboard-co');
    expect(slugify('x'.repeat(100)).length).toBeLessThanOrEqual(48);
  });

  it('signup schema enforces the password policy', () => {
    const ok = { businessName: 'Luxe', industry: 'salon', timeZone: 'America/Chicago', currency: 'USD', ownerName: 'Ana', email: 'ana@example.com', password: 'long enough passphrase' };
    expect(signupSchema.safeParse(ok).success).toBe(true);
    expect(signupSchema.safeParse({ ...ok, password: 'short' }).success).toBe(false);
    expect(signupSchema.safeParse({ ...ok, industry: 'casino' }).success).toBe(false);
    expect(signupSchema.safeParse({ ...ok, currency: 'usd' }).success).toBe(false);
  });
});
