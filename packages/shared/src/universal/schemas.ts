import { z } from 'zod';
import { newPasswordSchema, refineNewPassword } from '../password';
import { OCCASIONS } from '../occasions';
import {
  BOOKING_SOURCES,
  EVENT_TYPES,
  INDUSTRIES,
  INTAKE_FIELD_TYPES,
  MAX_RANGE_DAYS,
  PAYMENT_MODES,
  PRICE_UNITS,
  RESOURCE_TYPES,
  ROLES,
  SERVICE_MODELS,
  WAITLIST_STATUSES,
} from '../constants';

/** Validation for the universal booking API (docs/universal-design.md §6–§7). */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:mm');
const id = z.string().min(1).max(64);
const tenant = z.string().min(1).max(80);
const instant = z.iso.datetime({ offset: true });
const phone = z.string().regex(/^\+?[0-9 ()-]{7,20}$/, 'Invalid phone number');

function daysBetween(a: string, b: string) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/* ---------- intake (custom) fields ---------- */

export const intakeFieldSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'lowercase letters, digits and _'),
    label: z.string().trim().min(1).max(80),
    type: z.enum(INTAKE_FIELD_TYPES),
    required: z.boolean().default(false),
    options: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
    help: z.string().max(200).optional(),
  })
  .refine((f) => f.type !== 'select' || (f.options && f.options.length > 0), { message: 'select fields need options' });
export type IntakeField = z.infer<typeof intakeFieldSchema>;

export const intakeFieldsSchema = z
  .array(intakeFieldSchema)
  .max(20)
  .refine((fs) => new Set(fs.map((f) => f.key)).size === fs.length, { message: 'field keys must be unique' });

export const customFieldValuesSchema = z.record(z.string().max(40), z.union([z.string().max(1000), z.number(), z.boolean()])).optional();

/** Check submitted values against a service's intake fields. Returns issues (empty = valid) and the cleaned values. */
export function validateCustomFields(fields: IntakeField[], values: Record<string, unknown> | undefined) {
  const issues: { path: string; message: string }[] = [];
  const out: Record<string, string | number | boolean> = {};
  const v = values ?? {};
  for (const f of fields) {
    const raw = v[f.key];
    const empty = raw === undefined || raw === null || raw === '' || (f.type === 'checkbox' && raw === false);
    if (empty) {
      if (f.required) issues.push({ path: `custom_fields.${f.key}`, message: `${f.label} is required` });
      continue;
    }
    switch (f.type) {
      case 'checkbox':
        if (typeof raw !== 'boolean') issues.push({ path: `custom_fields.${f.key}`, message: 'Expected true or false' });
        else out[f.key] = raw;
        break;
      case 'number': {
        const n = typeof raw === 'number' ? raw : Number(raw);
        if (!Number.isFinite(n)) issues.push({ path: `custom_fields.${f.key}`, message: 'Expected a number' });
        else out[f.key] = n;
        break;
      }
      case 'select':
        if (typeof raw !== 'string' || !f.options?.includes(raw)) issues.push({ path: `custom_fields.${f.key}`, message: 'Choose one of the options' });
        else out[f.key] = raw;
        break;
      case 'date':
        if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) issues.push({ path: `custom_fields.${f.key}`, message: 'Expected YYYY-MM-DD' });
        else out[f.key] = raw;
        break;
      default:
        if (typeof raw !== 'string') issues.push({ path: `custom_fields.${f.key}`, message: 'Expected text' });
        else out[f.key] = raw.trim().slice(0, f.type === 'textarea' ? 1000 : 200);
    }
  }
  for (const k of Object.keys(v)) if (!fields.some((f) => f.key === k)) issues.push({ path: `custom_fields.${k}`, message: 'Unknown field' });
  return { issues, values: out };
}

/* ---------- public (snake_case) ---------- */

export const serviceAvailabilityQuerySchema = z.object({
  tenant,
  date: isoDate,
  quantity: z.coerce.number().int().min(1).max(500).default(1),
  resource_id: id.optional(),
  duration_minutes: z.coerce.number().int().min(5).max(43200).optional(),
});
export type ServiceAvailabilityQuery = z.infer<typeof serviceAvailabilityQuerySchema>;

export const sessionsQuerySchema = z
  .object({ tenant, from: isoDate, to: isoDate, quantity: z.coerce.number().int().min(1).max(500).default(1) })
  .refine((q) => daysBetween(q.from, q.to) >= 0 && daysBetween(q.from, q.to) <= MAX_RANGE_DAYS, {
    message: `from must be on or before to, at most ${MAX_RANGE_DAYS} days`,
    path: ['to'],
  });

export const stayQuerySchema = z.object({
  tenant,
  check_in: isoDate,
  check_out: isoDate,
  quantity: z.coerce.number().int().min(1).max(50).default(1),
});

export const stayCalendarQuerySchema = z.object({
  tenant,
  from: isoDate,
  days: z.coerce.number().int().min(1).max(62).default(MAX_RANGE_DAYS),
});

export const createServiceHoldSchema = z
  .object({
    tenant,
    service_id: id,
    quantity: z.number().int().min(1).max(500).default(1),
    start: instant.optional(),
    duration_minutes: z.number().int().min(5).max(43200).optional(),
    resource_id: id.optional(),
    session_id: id.optional(),
    check_in: isoDate.optional(),
    check_out: isoDate.optional(),
  })
  .refine((h) => h.start || h.session_id || (h.check_in && h.check_out), {
    message: 'Provide start, session_id, or check_in and check_out',
    path: ['start'],
  });
export type CreateServiceHoldInput = z.infer<typeof createServiceHoldSchema>;

export const serviceRescheduleSchema = z
  .object({
    start: instant.optional(),
    duration_minutes: z.number().int().min(5).max(43200).optional(),
    session_id: id.optional(),
    check_in: isoDate.optional(),
    check_out: isoDate.optional(),
  })
  .refine((h) => h.start || h.session_id || (h.check_in && h.check_out), {
    message: 'Provide start, session_id, or check_in and check_out',
    path: ['start'],
  });
export type ServiceRescheduleInput = z.infer<typeof serviceRescheduleSchema>;

export const waitlistJoinSchema = z
  .object({
    tenant,
    service_id: id.optional(),
    session_id: id.optional(),
    date: isoDate,
    party_size: z.number().int().min(1).max(500),
    preferred_from: hhmm.optional(),
    preferred_to: hhmm.optional(),
    guest: z
      .object({ name: z.string().trim().min(1).max(120), email: z.email().max(254).optional(), phone: phone.optional() })
      .refine((g) => g.email || g.phone, { message: 'Email or phone is required' }),
    note: z.string().max(500).optional(),
  })
  .refine((w) => !w.preferred_from || !w.preferred_to || w.preferred_from < w.preferred_to, {
    message: 'preferred_from must be before preferred_to',
    path: ['preferred_to'],
  });
export type WaitlistJoinInput = z.infer<typeof waitlistJoinSchema>;

/* ---------- admin (camelCase) ---------- */

const serviceFields = {
  name: z.string().trim().min(1).max(120),
  description: z.string().max(2000).nullable().optional(),
  category: z.string().max(60).nullable().optional(),
  durationMinutes: z.number().int().min(5).max(43200),
  maxDurationMinutes: z.number().int().min(5).max(43200).nullable().optional(),
  bufferBeforeMinutes: z.number().int().min(0).max(1440).default(0),
  bufferAfterMinutes: z.number().int().min(0).max(1440).default(0),
  slotIntervalMinutes: z.number().int().refine((n) => [5, 10, 15, 20, 30, 60, 120].includes(n), 'One of 5, 10, 15, 20, 30, 60, 120').default(15),
  priceMinor: z.number().int().min(0).max(100_000_000).default(0),
  currency: z.string().regex(/^[A-Z]{3}$/).default('USD'),
  priceUnit: z.enum(PRICE_UNITS).default('FLAT'),
  taxRateBps: z.number().int().min(0).max(10_000).default(0),
  paymentMode: z.enum(PAYMENT_MODES).default('PAY_ON_ARRIVAL'),
  depositMinor: z.number().int().min(0).nullable().optional(),
  depositPercent: z.number().int().min(1).max(100).nullable().optional(),
  requiresApproval: z.boolean().default(false),
  maxQuantity: z.number().int().min(1).max(500).default(1),
  minNights: z.number().int().min(1).max(365).default(1),
  maxNights: z.number().int().min(1).max(365).default(30),
  checkInTime: hhmm.default('15:00'),
  checkOutTime: hhmm.default('11:00'),
  minNoticeMinutes: z.number().int().min(0).max(43200).default(60),
  maxDaysAhead: z.number().int().min(1).max(730).default(90),
  cancelCutoffMinutes: z.number().int().min(0).max(43200).default(1440),
  fulfillment: z.enum(['IN_PERSON', 'VIRTUAL']).default('IN_PERSON'),
  intakeFields: intakeFieldsSchema.default([]),
  onlineBookable: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(10_000).default(0),
};

const serviceRefinements = <T extends z.ZodType<Record<string, unknown>>>(s: T) =>
  s
    .refine((v) => v.maxDurationMinutes == null || v.durationMinutes == null || (v.maxDurationMinutes as number) >= (v.durationMinutes as number), {
      message: 'maxDurationMinutes must be >= durationMinutes',
      path: ['maxDurationMinutes'],
    })
    .refine((v) => v.minNights == null || v.maxNights == null || (v.maxNights as number) >= (v.minNights as number), {
      message: 'maxNights must be >= minNights',
      path: ['maxNights'],
    })
    .refine((v) => v.paymentMode !== 'DEPOSIT' || v.depositMinor != null || v.depositPercent != null, {
      message: 'A deposit needs depositMinor or depositPercent',
      path: ['depositMinor'],
    });

export const createServiceSchema = serviceRefinements(z.object({ model: z.enum(SERVICE_MODELS), ...serviceFields }));
export type CreateServiceInput = z.infer<typeof createServiceSchema>;

/** PATCH: every field optional, no defaults applied, model cannot change. */
export const patchServiceSchema = serviceRefinements(
  z.object(Object.fromEntries(Object.entries(serviceFields).map(([k, v]) => [k, (v as z.ZodType).optional()])) as {
    [K in keyof typeof serviceFields]: z.ZodOptional<z.ZodType<z.output<(typeof serviceFields)[K]>>>;
  }).extend({ active: z.boolean().optional() }),
);
export type PatchServiceInput = z.infer<typeof patchServiceSchema>;

export const serviceLinksSchema = z.object({
  links: z
    .array(z.object({ resourceId: id, role: z.string().regex(/^[a-z][a-z0-9_]{0,29}$/).default('primary') }))
    .max(200)
    .refine((ls) => new Set(ls.map((l) => `${l.resourceId}|${l.role}`)).size === ls.length, { message: 'duplicate link' }),
});

export const createResourceSchema = z.object({
  type: z.enum(RESOURCE_TYPES),
  name: z.string().trim().min(1).max(80),
  description: z.string().max(500).nullable().optional(),
  userId: id.nullable().optional(),
  capacity: z.number().int().min(1).max(10_000).default(1),
  attributes: z.record(z.string().max(40), z.union([z.string().max(200), z.number(), z.boolean()])).default({}),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
  sortOrder: z.number().int().min(0).max(10_000).default(0),
});

export const patchResourceSchema = z.object({
  type: z.enum(RESOURCE_TYPES).optional(),
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().max(500).nullable().optional(),
  userId: id.nullable().optional(),
  capacity: z.number().int().min(1).max(10_000).optional(),
  attributes: z.record(z.string().max(40), z.union([z.string().max(200), z.number(), z.boolean()])).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  active: z.boolean().optional(),
});

export const resourceHoursSchema = z.object({
  hours: z
    .array(z.object({ weekday: z.number().int().min(1).max(7), startTime: hhmm, endTime: hhmm }).refine((h) => h.startTime < h.endTime, { message: 'startTime must be before endTime' }))
    .max(50),
});

export const blackoutSchema = z
  .object({ resourceId: id.nullable().optional(), startAt: instant, endAt: instant, reason: z.string().max(200).optional() })
  .refine((b) => Date.parse(b.startAt) < Date.parse(b.endAt), { message: 'startAt must be before endAt', path: ['endAt'] })
  .refine((b) => Date.parse(b.endAt) - Date.parse(b.startAt) <= 366 * 86_400_000, { message: 'At most 366 days', path: ['endAt'] });

export const createSessionSchema = z.object({
  serviceId: id,
  startAt: instant,
  capacity: z.number().int().min(1).max(500).optional(),
  resourceId: id.nullable().optional(),
  note: z.string().max(300).optional(),
});

export const bulkSessionsSchema = z
  .object({
    serviceId: id,
    weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    startTime: hhmm,
    from: isoDate,
    to: isoDate,
    capacity: z.number().int().min(1).max(500).optional(),
    resourceId: id.nullable().optional(),
    note: z.string().max(300).optional(),
  })
  .refine((b) => daysBetween(b.from, b.to) >= 0 && daysBetween(b.from, b.to) <= 180, { message: 'from <= to, at most 180 days', path: ['to'] });

export const patchSessionSchema = z.object({ capacity: z.number().int().min(1).max(500).optional(), note: z.string().max(300).nullable().optional() });
export const cancelSessionSchema = z.object({ reason: z.string().trim().min(1).max(300) });

export const ratesSchema = z.object({
  rates: z
    .array(z.object({ date: isoDate, priceMinor: z.number().int().min(0).max(100_000_000).nullable() }))
    .max(366)
    .refine((rs) => new Set(rs.map((r) => r.date)).size === rs.length, { message: 'duplicate date' }),
});

export const adminServiceBookingSchema = z
  .object({
    serviceId: id,
    quantity: z.number().int().min(1).max(500).default(1),
    start: instant.optional(),
    durationMinutes: z.number().int().min(5).max(43200).optional(),
    resourceId: id.optional(),
    sessionId: id.optional(),
    checkIn: isoDate.optional(),
    checkOut: isoDate.optional(),
    source: z.enum(BOOKING_SOURCES).default('PHONE'),
    guest: z.object({ name: z.string().trim().min(1).max(120), email: z.email().optional(), phone: z.string().max(30).optional() }),
    note: z.string().max(500).optional(),
    occasion: z.enum(OCCASIONS).optional(),
    customFields: customFieldValuesSchema,
  })
  .refine((h) => h.start || h.sessionId || (h.checkIn && h.checkOut), { message: 'Provide start, sessionId, or checkIn and checkOut', path: ['start'] });

export const adminServiceReschedule = z
  .object({
    start: instant.optional(),
    durationMinutes: z.number().int().min(5).max(43200).optional(),
    resourceId: id.optional(),
    sessionId: id.optional(),
    checkIn: isoDate.optional(),
    checkOut: isoDate.optional(),
    quantity: z.number().int().min(1).max(500).optional(),
    note: z.string().max(500).optional(),
  });

export const waitlistAdminQuerySchema = z.object({ status: z.enum(WAITLIST_STATUSES).optional() });

export const industrySetupSchema = z.object({ template: z.enum(INDUSTRIES) });

const webhookEvent = z.union([z.literal('*'), z.enum(EVENT_TYPES)]);
export const createWebhookEndpointSchema = z.object({
  url: z.url().max(500),
  description: z.string().max(200).optional(),
  events: z.array(webhookEvent).min(1).max(50).default(['*']),
});
export const patchWebhookEndpointSchema = z.object({
  url: z.url().max(500).optional(),
  description: z.string().max(200).nullable().optional(),
  events: z.array(webhookEvent).min(1).max(50).optional(),
  active: z.boolean().optional(),
});

export const memberRoleSchema = z.object({ role: z.enum(ROLES) });

/** Password policy: see ../password.ts (NIST SP 800-63B-4, OWASP ASVS 5 §6.2). Name/email checks run in the API. */
export const passwordChangeSchema = z
  .object({ currentPassword: z.string().min(1).max(200), newPassword: newPasswordSchema })
  .superRefine((p, ctx) => {
    if (p.currentPassword === p.newPassword) ctx.addIssue({ code: 'custom', message: 'Choose a different password', path: ['newPassword'] });
    else refineNewPassword(p.newPassword, ctx, ['newPassword']);
  });
