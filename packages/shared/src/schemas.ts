import { z } from 'zod';
import { BOOKING_SOURCES, RESERVATION_STATUSES, ROLES } from './constants';
import { RESTAURANT_STYLES } from './templates/restaurant.v1';
import { OCCASIONS } from './occasions';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:mm');
const id = z.string().min(1).max(64);

/* ---------- Public (diner) API ---------- */

export const availabilityQuerySchema = z.object({
  tenant: z.string().min(1).max(80),
  date: isoDate,
  party_size: z.coerce.number().int().min(1).max(50),
  area_id: id.optional(),
});
export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;

export const createHoldSchema = z.object({
  tenant: z.string().min(1).max(80),
  start: z.iso.datetime({ offset: true }),
  party_size: z.number().int().min(1).max(50),
  area_id: id.optional(),
});
export type CreateHoldInput = z.infer<typeof createHoldSchema>;

export const guestSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    email: z.email().max(254).optional(),
    phone: z
      .string()
      .regex(/^\+?[0-9 ()-]{7,20}$/, 'Invalid phone number')
      .optional(),
    marketing_consent: z.boolean().optional().default(false),
    sms_consent: z.boolean().optional().default(false),
  })
  .refine((g) => g.email || g.phone, { message: 'Email or phone is required' });

export const confirmBookingSchema = z.object({
  hold_token: z.string().min(16).max(128),
  guest: guestSchema,
  note: z.string().max(500).optional(),
  /** Special occasion (birthday, anniversary, …), optional. */
  occasion: z.enum(OCCASIONS).optional(),
  policy_accepted: z.literal(true),
  consent_version: z.string().min(1).max(40),
  /** Service intake answers, validated against the service's intake_fields by the API. */
  custom_fields: z.record(z.string().max(40), z.union([z.string().max(1000), z.number(), z.boolean()])).optional(),
});
export type ConfirmBookingInput = z.infer<typeof confirmBookingSchema>;

export const rescheduleSchema = z.object({
  start: z.iso.datetime({ offset: true }),
  party_size: z.number().int().min(1).max(50).optional(),
});

export const cancelSchema = z.object({ reason: z.string().max(300).optional() });

/* ---------- Admin (staff) API ---------- */

export const loginSchema = z.object({ email: z.email(), password: z.string().min(1).max(200) });
export const mfaVerifySchema = z.object({ challengeId: z.string().min(1), code: z.string().regex(/^\d{6}$/) });

/** Public link shown to customers: http(s) only, so a javascript: or data: URL can never be saved. */
export const webLink = z.url({ protocol: /^https?$/, hostname: z.regexes.domain }).max(500);
/** Instagram username; a leading "@" or a full profile URL is reduced to the bare handle. */
export const instagramHandle = z
  .string()
  .trim()
  .transform((v) => v.replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/^@/, '').replace(/\/+$/, ''))
  .pipe(z.string().regex(/^[A-Za-z0-9._]{1,30}$/, 'Enter an Instagram username like @yourbusiness'));

/** Customer asks for their manage links to be emailed (no account, no enumeration). */
export const bookingLookupSchema = z.object({
  tenant: z.string().min(1).max(80),
  email: z.email().max(254),
});
export type BookingLookupInput = z.infer<typeof bookingLookupSchema>;

export const updateTenantSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  address: z.string().max(300).optional(),
  phone: z.string().max(30).optional(),
  email: z.email().optional(),
  timeZone: z.string().min(3).max(64).optional(),
  description: z.string().max(1000).optional(),
  menuUrl: webLink.nullable().optional(),
  websiteUrl: webLink.nullable().optional(),
  instagram: instagramHandle.nullable().optional(),
});

export const autoPopulateSchema = z.object({
  tableCount: z.number().int().min(1).max(200),
  style: z.enum(RESTAURANT_STYLES).default('casual'),
});

export const areaSchema = z.object({
  name: z.string().min(1).max(60),
  onlineBookable: z.boolean().default(true),
  sortOrder: z.number().int().min(0).default(0),
});

export const tableSchema = z
  .object({
    areaId: id,
    name: z.string().min(1).max(30),
    minSeats: z.number().int().min(1).max(50),
    maxSeats: z.number().int().min(1).max(50),
    onlineBookable: z.boolean().default(true),
  })
  .refine((t) => t.minSeats <= t.maxSeats, { message: 'minSeats must be <= maxSeats' });

export const servicePeriodSchema = z.object({
  name: z.string().min(1).max(40),
  weekday: z.number().int().min(1).max(7), // ISO weekday: 1 = Monday
  startTime: hhmm,
  endTime: hhmm,
});

export const closureSchema = z.object({
  date: isoDate,
  reason: z.string().max(200).optional(),
});

export const bookingRulesSchema = z.object({
  slotMinutes: z.number().int().refine((n) => [10, 15, 20, 30, 60].includes(n)),
  maxDaysAhead: z.number().int().min(1).max(365),
  minNoticeMinutes: z.number().int().min(0).max(10080),
  minParty: z.number().int().min(1),
  maxParty: z.number().int().min(1).max(50),
  cancelCutoffMinutes: z.number().int().min(0).max(10080),
  depositFromPartySize: z.number().int().min(1).nullable(),
  depositPerGuestMinor: z.number().int().min(0),
  currency: z.string().length(3),
  turnTimes: z.record(z.string().regex(/^\d+-\d+$/), z.number().int().min(15).max(480)),
});

export const adminBookingSchema = z.object({
  start: z.iso.datetime({ offset: true }).optional(), // omitted for walk-ins = now
  partySize: z.number().int().min(1).max(50),
  tableId: id.optional(),
  source: z.enum(BOOKING_SOURCES).default('PHONE'),
  guest: z.object({
    name: z.string().min(1).max(120),
    email: z.email().optional(),
    phone: z.string().max(30).optional(),
  }),
  note: z.string().max(500).optional(),
  occasion: z.enum(OCCASIONS).optional(),
});

export const adminPatchBookingSchema = z.object({
  start: z.iso.datetime({ offset: true }).optional(),
  tableId: id.optional(),
  partySize: z.number().int().min(1).max(50).optional(),
  note: z.string().max(500).optional(),
});

export const statusChangeSchema = z.object({
  status: z.enum(RESERVATION_STATUSES),
  reason: z.string().max(300).optional(),
});

export const guestPatchSchema = z.object({
  notes: z.string().max(2000).optional(),
  tags: z.array(z.string().max(30)).max(20).optional(),
});

export const inviteMemberSchema = z.object({
  email: z.email(),
  name: z.string().min(1).max(120),
  role: z.enum(ROLES),
});

export const widgetSettingsSchema = z.object({
  allowedOrigins: z.array(z.url()).max(20),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  logoUrl: z.url().nullable().optional(),
});
