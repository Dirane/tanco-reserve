import { z } from 'zod';

/**
 * Privileges of Tanco staff in the platform console (/platform, API /v1/platform). Each staff account holds
 * an explicit list; access levels below are only shortcuts that fill the list. Checked on every request.
 */
export const PLATFORM_PERMISSIONS = ['tenants.view', 'tenants.suspend', 'staff.manage', 'activity.view', 'billing.manage'] as const;
export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];

/** Privileges that only make sense together with another one. */
export const PLATFORM_PERMISSION_REQUIRES: Partial<Record<PlatformPermission, PlatformPermission[]>> = {
  'tenants.suspend': ['tenants.view'],
};

/** Ready-made access levels (least privilege first). Anything else is shown as "Custom". */
export const PLATFORM_ACCESS_LEVELS = {
  support: ['tenants.view'],
  operations: ['tenants.view', 'tenants.suspend', 'activity.view'],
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
});
