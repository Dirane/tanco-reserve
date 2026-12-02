import { z } from 'zod';
import { INDUSTRIES } from './constants';

/**
 * Privileges of Tanco staff in the platform console (/platform, API /v1/platform). Each staff account holds
 * an explicit list; access levels below are only shortcuts that fill the list. Checked on every request.
 */
export const PLATFORM_PERMISSIONS = [
  'tenants.view',
  'tenants.suspend',
  /** Help business owners: reset a business admin's password, internal notes. */
  'tenants.support',
  'staff.manage',
  'activity.view',
  'billing.manage',
  /** Reports and CSV exports (businesses, subscriptions, bills). */
  'reports.view',
] as const;
export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];

/** Privileges that only make sense together with another one. */
export const PLATFORM_PERMISSION_REQUIRES: Partial<Record<PlatformPermission, PlatformPermission[]>> = {
  'tenants.suspend': ['tenants.view'],
  'tenants.support': ['tenants.view'],
};

/** Ready-made access levels (least privilege first). Anything else is shown as "Custom". */
export const PLATFORM_ACCESS_LEVELS = {
  support: ['tenants.view', 'tenants.support'],
  operations: ['tenants.view', 'tenants.suspend', 'tenants.support', 'activity.view', 'reports.view'],
  admin: [...PLATFORM_PERMISSIONS],
} as const satisfies Record<string, readonly PlatformPermission[]>;
export type PlatformAccessLevel = keyof typeof PLATFORM_ACCESS_LEVELS | 'custom';

/** Sorted, de-duplicated, with required companions added (e.g. suspend implies view). */
export function normalizePlatformPermissions(input: readonly string[]): PlatformPermission[] {
  const set = new Set(input.filter((p): p is PlatformPermission => (PLATFORM_PERMISSIONS as readonly string[]).includes(p)));
  for (const p of [...set]) for (const req of PLATFORM_PERMISSION_REQUIRES[p] ?? []) set.add(req);
  return PLATFORM_PERMISSIONS.filter((p) => set.has(p));
}

export function platformAccessLevel(perms: readonly string[]): PlatformAccessLevel {
  const n = normalizePlatformPermissions(perms).join(',');
  for (const [level, list] of Object.entries(PLATFORM_ACCESS_LEVELS)) if ([...list].join(',') === n) return level as PlatformAccessLevel;
  return 'custom';
}

const permissionList = z
  .array(z.enum(PLATFORM_PERMISSIONS))
  .min(1, 'Give at least one privilege')
  .max(PLATFORM_PERMISSIONS.length)
  .transform(normalizePlatformPermissions);

/** POST /v1/platform/staff */
export const platformStaffCreateSchema = z.object({
  email: z.email().max(254).transform((e) => e.trim().toLowerCase()),
  name: z.string().trim().min(1).max(120),
  permissions: permissionList,
});
export type PlatformStaffCreateInput = z.infer<typeof platformStaffCreateSchema>;

/** PATCH /v1/platform/staff/{id} */
export const platformStaffUpdateSchema = z
  .object({ name: z.string().trim().min(1).max(120).optional(), permissions: permissionList.optional() })
  .refine((v) => v.name !== undefined || v.permissions !== undefined, { message: 'Nothing to change' });
export type PlatformStaffUpdateInput = z.infer<typeof platformStaffUpdateSchema>;

/** GET /v1/platform/activity */
export const platformActivityQuerySchema = z.object({
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  /** Page-based alternative to the cursor (1-based; returns the total). */
  page: z.coerce.number().int().min(1).max(10_000).optional(),
});

/* ---------- Business administration (platform console) ---------- */

export const BUSINESS_PLAN_FILTERS = ['none', 'active', 'trialing', 'ending', 'expiring', 'ended'] as const;
export type BusinessPlanFilter = (typeof BUSINESS_PLAN_FILTERS)[number];

/** Payment reminders a business can be sent (the right one is picked from its plan state). */
export const REMINDER_KINDS = ['no_plan', 'renewal_upcoming', 'plan_ending', 'plan_ended'] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

/** Placeholders a reminder message can use, per reminder (filled in per business when sending). */
export const REMINDER_PLACEHOLDERS: Record<ReminderKind, readonly string[]> = {
  no_plan: ['business'],
  renewal_upcoming: ['business', 'plan', 'date', 'amount', 'months'],
  plan_ending: ['business', 'plan', 'date'],
  plan_ended: ['business', 'plan', 'date'],
};

/** Placeholders used in a text that this reminder can't fill (empty = fine). */
export function unknownPlaceholders(kind: ReminderKind, text: string): string[] {
  const used = [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);
  return [...new Set(used.filter((p) => !REMINDER_PLACEHOLDERS[kind].includes(p)))];
}

/** An edited reminder (plain text; the greeting, button and footer are always added by Tanco). */
export const reminderTemplateSchema = z.object({
  subject: z.string().trim().min(1, 'Write a subject').max(150).regex(/^[^\r\n]*$/, 'The subject must be one line'),
  body: z.string().trim().min(1, 'Write a message').max(3000),
});
export type ReminderTemplate = z.infer<typeof reminderTemplateSchema>;

const tenantIdList = z.array(z.string().min(1).max(64)).min(1).max(200);

/** POST /v1/platform/billing/reminders/preview */
export const previewRemindersSchema = z.object({ tenantIds: tenantIdList });

/** POST /v1/platform/billing/reminders */
export const sendRemindersSchema = z
  .object({
    tenantIds: tenantIdList,
    /** Send even if the same reminder went out in the last 24 hours. */
    force: z.boolean().default(false),
    /** Edited messages per reminder; omitted kinds use the standard message. */
    templates: z.partialRecord(z.enum(REMINDER_KINDS), reminderTemplateSchema).optional(),
  })
  .superRefine((v, ctx) => {
    for (const [kind, tpl] of Object.entries(v.templates ?? {}) as [ReminderKind, ReminderTemplate][]) {
      const bad = unknownPlaceholders(kind, `${tpl.subject} ${tpl.body}`);
      if (bad.length)
        ctx.addIssue({ code: 'custom', path: ['templates', kind], message: `Unknown placeholder${bad.length > 1 ? 's' : ''} {${bad.join('}, {')}}. Use ${REMINDER_PLACEHOLDERS[kind].map((p) => `{${p}}`).join(', ')}.` });
    }
  });

/** Page-based lists in the platform console (1-based page, total returned). */
export const pageSchema = {
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  pageSize: z.coerce.number().int().min(5).max(100).optional(),
};

/** GET /v1/platform/billing/subscriptions */
export const platformSubscriptionsQuerySchema = z.object({
  status: z.enum(['TRIALING', 'ACTIVE', 'CANCELED']).optional(),
  planId: z.string().min(1).max(64).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  ...pageSchema,
});

/** POST /v1/platform/tenants/{id}/notes */
export const platformNoteSchema = z.object({ body: z.string().trim().min(1, 'Write a note').max(2000) });

/** POST /v1/platform/tenants/{id}/subscription/extend — free days, e.g. as a goodwill gesture. */
export const extendSubscriptionSchema = z.object({
  days: z.number().int().min(1).max(365),
  reason: z.string().trim().min(5, 'Give a reason of at least 5 characters').max(300),
});

/** POST /v1/platform/tenants/{id}/subscription/cancel | resume */
export const subscriptionReasonSchema = z.object({ reason: z.string().trim().min(5, 'Give a reason of at least 5 characters').max(300) });

/** GET /v1/platform/reports and the CSV exports: a date range (UTC days, inclusive) and optional filters. */
export const platformRangeSchema = z
  .object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD').optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD').optional(),
    /** Business type. */
    industry: z.enum(INDUSTRIES).optional(),
    /** Subscription plan id (bills and subscriptions on that plan). */
    planId: z.string().min(1).max(64).optional(),
    /** Business status. */
    status: z.enum(['DRAFT', 'LIVE', 'SUSPENDED']).optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { message: 'The start must be on or before the end', path: ['to'] });

/* ---------- Your account (every signed-in user) ---------- */

/** PATCH /v1/auth/account */
export const accountUpdateSchema = z.object({ name: z.string().trim().min(1, 'Enter your name').max(120) });
