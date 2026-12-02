import { z } from 'zod';
import { INDUSTRIES, type Industry } from './constants';

/**
 * Tanco subscriptions: a business pays one flat monthly price for its plan. There are no booking fees, no per-guest
 * fees and no other charges on top. Tanco staff (platform permission billing.manage) set the plans, prices and
 * promotion codes, and can give a business type its own plans.
 *
 * All money is integer minor units (cents) in PLAN_CURRENCY.
 */

export const PLAN_CURRENCY = 'USD';
export const SUBSCRIPTION_STATUSES = ['TRIALING', 'ACTIVE', 'CANCELED'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
export const PROMOTION_KINDS = ['PERCENT', 'AMOUNT'] as const;
export type PromotionKind = (typeof PROMOTION_KINDS)[number];

/**
 * What a plan can include, grouped like a comparison table (Tanco staff tick these per plan).
 * Only things the product really does are listed here.
 */
export const PLAN_FEATURE_GROUPS = [
  {
    key: 'bookings',
    label: 'Take more bookings',
    features: [
      { key: 'booking_page', label: 'Booking page and website widget' },
      { key: 'occasions', label: 'Special occasions on bookings' },
      { key: 'online_payments', label: 'Deposits and online payments' },
      { key: 'waitlist', label: 'Online waitlist' },
      { key: 'custom_branding', label: 'Your logo and colours on the booking page' },
    ],
  },
  {
    key: 'operations',
    label: 'Run your day',
    features: [
      { key: 'calendar', label: 'Calendar, today view and timeline' },
      { key: 'team', label: 'Team accounts with roles' },
      { key: 'email_reminders', label: 'Email confirmations and reminders' },
      { key: 'sms_reminders', label: 'Text message reminders' },
      { key: 'calendar_sync', label: 'Google Calendar sync' },
      { key: 'reports', label: 'Reports and exports' },
    ],
  },
  {
    key: 'customers',
    label: 'Know your customers and connect your tools',
    features: [
      { key: 'guest_profiles', label: 'Customer profiles, tags and notes' },
      { key: 'activity_log', label: 'Activity log' },
      { key: 'webhooks_api', label: 'Webhooks and API access' },
      { key: 'integrations', label: 'Integrations' },
      { key: 'priority_support', label: 'Priority support' },
    ],
  },
] as const;
export type PlanFeatureKey = (typeof PLAN_FEATURE_GROUPS)[number]['features'][number]['key'];
export const PLAN_FEATURE_KEYS = PLAN_FEATURE_GROUPS.flatMap((g) => g.features.map((f) => f.key)) as PlanFeatureKey[];

const BASIC_INCLUDES: PlanFeatureKey[] = ['booking_page', 'occasions', 'calendar', 'team', 'email_reminders', 'guest_profiles'];
const CORE_INCLUDES: PlanFeatureKey[] = [...BASIC_INCLUDES, 'online_payments', 'waitlist', 'sms_reminders', 'calendar_sync', 'reports'];

/** The plans every business type gets until Tanco gives a type its own (seeded; prices editable). */
export const DEFAULT_PLANS = [
  {
    key: 'basic',
    name: 'Basic',
    priceMinor: 2500,
    description: 'Everything you need to take bookings online.',
    includes: BASIC_INCLUDES,
    features: ['Online booking page and website widget', 'Calendar and today view', 'Customer list with visit history', 'Email confirmations and reminders'],
  },
  {
    key: 'core',
    name: 'Core',
    priceMinor: 5000,
    highlighted: true,
    description: 'For busy teams that want fewer no-shows.',
    includes: CORE_INCLUDES,
    features: ['Everything in Basic', 'Text message reminders', 'Waitlist', 'Deposits and online payments', 'Reports', 'Calendar sync'],
  },
  {
    key: 'pro',
    name: 'Pro',
    priceMinor: 10000,
    description: 'For businesses that connect Tanco to other tools.',
    includes: PLAN_FEATURE_KEYS,
    features: ['Everything in Core', 'Webhooks and API access', 'Integrations', 'Custom branding on the booking page', 'Activity log', 'Priority support'],
  },
] as const;

export interface PlanLike {
  industry: string | null;
  active: boolean;
}

/**
 * The plans a business can choose: its business type's own plans when Tanco has made any active ones,
 * otherwise the plans for all business types.
 */
export function plansForIndustry<P extends PlanLike>(plans: readonly P[], industry: string | null | undefined): P[] {
  const active = plans.filter((p) => p.active);
  const own = industry ? active.filter((p) => p.industry === industry) : [];
  return own.length ? own : active.filter((p) => p.industry === null);
}

export interface PromotionLike {
  kind: PromotionKind;
  /** PERCENT: 1–100. AMOUNT: minor units. */
  value: number;
}

/** Discount for one monthly bill (never more than the price). */
export function discountFor(priceMinor: number, promo: PromotionLike | null | undefined): number {
  if (!promo) return 0;
  const d = promo.kind === 'PERCENT' ? Math.round((priceMinor * Math.min(promo.value, 100)) / 100) : promo.value;
  return Math.max(0, Math.min(priceMinor, d));
}

export interface PromotionWindow {
  active: boolean;
  startsAt: Date | string | null;
  endsAt: Date | string | null;
  maxRedemptions: number | null;
  redemptionCount: number;
  /** Plan ids it applies to; empty = every plan. */
  planIds: readonly string[];
}

export type PromotionProblem = 'inactive' | 'notStarted' | 'ended' | 'usedUp' | 'wrongPlan';

/** Why a code can't be used for this plan right now (null = it can). */
export function promotionProblem(p: PromotionWindow, planId: string, now = new Date()): PromotionProblem | null {
  if (!p.active) return 'inactive';
  if (p.startsAt && new Date(p.startsAt) > now) return 'notStarted';
  if (p.endsAt && new Date(p.endsAt) <= now) return 'ended';
  if (p.maxRedemptions !== null && p.redemptionCount >= p.maxRedemptions) return 'usedUp';
  if (p.planIds.length && !p.planIds.includes(planId)) return 'wrongPlan';
  return null;
}

export const PROMOTION_PROBLEM_TEXT: Record<PromotionProblem, string> = {
  inactive: 'This code is no longer valid',
  notStarted: 'This code is not valid yet',
  ended: 'This code has expired',
  usedUp: 'This code has been fully used',
  wrongPlan: 'This code does not apply to this plan',
};

/** The same day next month in UTC (31 Jan → 28/29 Feb). */
export function addMonth(d: Date, months = 1): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), lastDay), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
}

/* ---------- Billing periods (prepaid terms) ---------- */

/** How long a business pays for at once, with a discount for longer periods (managed by Tanco staff). */
export interface BillingTerm {
  months: number;
  discountPercent: number;
  active: boolean;
}

export const DEFAULT_BILLING_TERMS: BillingTerm[] = [
  { months: 1, discountPercent: 0, active: true },
  { months: 3, discountPercent: 5, active: true },
  { months: 6, discountPercent: 10, active: true },
  { months: 12, discountPercent: 15, active: true },
];

export interface TermQuoteInput {
  /** Monthly plan price. */
  priceMinor: number;
  months: number;
  termDiscountPercent: number;
  promo?: (PromotionLike & { durationMonths: number | null }) | null;
  /** Discounted months the promotion still has (renewals); defaults to its duration. */
  promoMonthsLeft?: number | null;
  /** Free days added to the first paid period (the plan's trial), 0 otherwise. */
  bonusDays?: number;
}

export interface TermQuote {
  months: number;
  priceMinor: number;
  /** price × months */
  subtotalMinor: number;
  termDiscountMinor: number;
  promoDiscountMinor: number;
  /** Months the promotion discount covers in this period. */
  promoMonths: number;
  /** What is paid: subtotal − discounts. Nothing else is ever added. */
  totalMinor: number;
  /** total ÷ months, for "$42.50 / month" displays. */
  perMonthMinor: number;
  bonusDays: number;
}

/**
 * The price of one billing period. Used by the API to charge and by the web app to show the same numbers.
 * The period discount applies to the monthly price; a promotion then applies to each covered month.
 */
export function quoteTerm(q: TermQuoteInput): TermQuote {
  const months = Math.max(1, Math.trunc(q.months));
  const pct = Math.min(100, Math.max(0, q.termDiscountPercent));
  const subtotalMinor = q.priceMinor * months;
  const termDiscountMinor = Math.round((subtotalMinor * pct) / 100);
  const monthlyAfterTerm = Math.round((q.priceMinor * (100 - pct)) / 100);
  const promoLeft = q.promo ? (q.promoMonthsLeft !== undefined && q.promoMonthsLeft !== null ? q.promoMonthsLeft : (q.promo.durationMonths ?? months)) : 0;
  const promoMonths = q.promo ? Math.max(0, Math.min(months, promoLeft)) : 0;
  const promoDiscountMinor = Math.min(subtotalMinor - termDiscountMinor, discountFor(monthlyAfterTerm, q.promo) * promoMonths);
  const totalMinor = Math.max(0, subtotalMinor - termDiscountMinor - promoDiscountMinor);
  return {
    months,
    priceMinor: q.priceMinor,
    subtotalMinor,
    termDiscountMinor,
    promoDiscountMinor,
    promoMonths,
    totalMinor,
    perMonthMinor: Math.round(totalMinor / months),
    bonusDays: q.bonusDays ?? 0,
  };
}

/** End of a period that starts now: N months on, plus any free days. */
export function termEnd(start: Date, months: number, bonusDays = 0): Date {
  return new Date(addMonth(start, months).getTime() + bonusDays * 86_400_000);
}

/* ---------- Schemas ---------- */

const promoCode = z
  .string()
  .trim()
  .min(3, 'Use at least 3 characters')
  .max(30)
  .regex(/^[A-Za-z0-9_-]+$/, 'Letters, numbers, - and _ only')
  .transform((s) => s.toUpperCase());

const industryOrAll = z.enum(INDUSTRIES).nullable();
const features = z.array(z.string().trim().min(1).max(120)).max(20);
/** Comparison-table features the plan includes (de-duplicated, catalogue order). */
const includes = z.array(z.enum(PLAN_FEATURE_KEYS as [PlanFeatureKey, ...PlanFeatureKey[]])).max(50).transform((l) => PLAN_FEATURE_KEYS.filter((k) => l.includes(k)));

/** POST /v1/platform/billing/plans */
export const planCreateSchema = z.object({
  name: z.string().trim().min(1).max(40),
  description: z.string().trim().max(200).default(''),
  /** null = all business types. */
  industry: industryOrAll.default(null),
  priceMinor: z.number().int().min(0).max(10_000_00),
  trialDays: z.number().int().min(0).max(90).default(0),
  features: features.default([]),
  includes: includes.default([]),
  highlighted: z.boolean().default(false),
  active: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(1000).default(0),
});
export type PlanCreateInput = z.infer<typeof planCreateSchema>;

/** PATCH /v1/platform/billing/plans/{id} — the business type of a plan can't change (create a new plan instead). */
export const planUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(40),
    description: z.string().trim().max(200),
    priceMinor: z.number().int().min(0).max(10_000_00),
    trialDays: z.number().int().min(0).max(90),
    features,
    includes,
    highlighted: z.boolean(),
    active: z.boolean(),
    sortOrder: z.number().int().min(0).max(1000),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });
export type PlanUpdateInput = z.infer<typeof planUpdateSchema>;

const promotionFields = {
  description: z.string().trim().max(200).default(''),
  kind: z.enum(PROMOTION_KINDS),
  value: z.number().int().min(1),
  /** Months the discount lasts; null = for as long as the subscription runs. */
  durationMonths: z.number().int().min(1).max(36).nullable().default(null),
  planIds: z.array(z.string().min(1).max(64)).max(50).default([]),
  startsAt: z.iso.datetime({ offset: true }).nullable().default(null),
  endsAt: z.iso.datetime({ offset: true }).nullable().default(null),
  maxRedemptions: z.number().int().min(1).max(100_000).nullable().default(null),
  active: z.boolean().default(true),
};

const promotionRules = <T extends { kind?: PromotionKind; value?: number; startsAt?: string | null; endsAt?: string | null }>(v: T, ctx: z.RefinementCtx) => {
  if (v.kind === 'PERCENT' && v.value !== undefined && v.value > 100) ctx.addIssue({ code: 'custom', path: ['value'], message: 'A percentage can be at most 100' });
  if (v.startsAt && v.endsAt && new Date(v.endsAt) <= new Date(v.startsAt)) ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'The end must be after the start' });
};

/** POST /v1/platform/billing/promotions */
export const promotionCreateSchema = z.object({ code: promoCode, ...promotionFields }).superRefine(promotionRules);
export type PromotionCreateInput = z.infer<typeof promotionCreateSchema>;

/** PATCH /v1/platform/billing/promotions/{id} — the code, kind and value are fixed once created. */
export const promotionUpdateSchema = z
  .object({
    description: promotionFields.description.unwrap(),
    planIds: z.array(z.string().min(1).max(64)).max(50),
    startsAt: z.iso.datetime({ offset: true }).nullable(),
    endsAt: z.iso.datetime({ offset: true }).nullable(),
    maxRedemptions: z.number().int().min(1).max(100_000).nullable(),
    active: z.boolean(),
  })
  .partial()
  .superRefine(promotionRules)
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });
export type PromotionUpdateInput = z.infer<typeof promotionUpdateSchema>;

/** GET /v1/platform/billing/subscriptions */
export const subscriptionsQuerySchema = z.object({
  status: z.enum(SUBSCRIPTION_STATUSES).optional(),
  planId: z.string().min(1).max(64).optional(),
});

/** POST /v1/admin/billing/subscription (choose or change plan). */
export const choosePlanSchema = z.object({
  planId: z.string().min(1).max(64),
  promoCode: promoCode.optional(),
});
export type ChoosePlanInput = z.infer<typeof choosePlanSchema>;

/** POST /v1/admin/billing/promo-preview and /promo */
export const promoCodeSchema = z.object({ code: promoCode, planId: z.string().min(1).max(64) });

/** PUT /v1/platform/billing/terms — the full list of billing periods. */
export const billingTermsSchema = z
  .object({
    terms: z
      .array(z.object({ months: z.number().int().min(1).max(36), discountPercent: z.number().int().min(0).max(50), active: z.boolean() }))
      .min(1)
      .max(8),
  })
  .superRefine((v, ctx) => {
    if (new Set(v.terms.map((t) => t.months)).size !== v.terms.length) ctx.addIssue({ code: 'custom', path: ['terms'], message: 'Each period can be listed once' });
    if (!v.terms.some((t) => t.active)) ctx.addIssue({ code: 'custom', path: ['terms'], message: 'Offer at least one period' });
  })
  .transform((v) => ({ terms: [...v.terms].sort((a, b) => a.months - b.months) }));

/** POST /v1/admin/billing/checkout and /quote — the server works out every amount. */
export const checkoutSchema = z.object({
  planId: z.string().min(1).max(64),
  months: z.number().int().min(1).max(36),
  promoCode: promoCode.optional(),
});
export type CheckoutInput = z.infer<typeof checkoutSchema>;

/** GET /v1/billing/plans (public price list) */
export const publicPlansQuerySchema = z.object({ industry: z.enum(INDUSTRIES).optional() });

export const isIndustry = (s: string | null | undefined): s is Industry => !!s && (INDUSTRIES as readonly string[]).includes(s);
