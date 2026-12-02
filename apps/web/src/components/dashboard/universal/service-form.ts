import { createServiceSchema, patchServiceSchema, quoteFor, type IntakeField, type PaymentMode, type PriceUnit, type Quote, type ResourceType, type ServiceModel } from '@tanco/shared';
import type { Service, ServiceLink } from '@/lib/types-admin';

/**
 * Pure model of the service editor (tabs General / Availability / Pricing / Resources / Forms / Policies).
 * Money is edited in major units as text and converted to integer minor units on save.
 */
export const SERVICE_TABS = ['general', 'availability', 'pricing', 'resources', 'forms', 'policies'] as const;
export type ServiceTab = (typeof SERVICE_TABS)[number];

export interface ServiceDraft {
  model: ServiceModel;
  name: string;
  category: string;
  description: string;
  durationMinutes: number;
  maxDurationMinutes: number | null;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  slotIntervalMinutes: number;
  minNoticeMinutes: number;
  maxDaysAhead: number;
  maxQuantity: number;
  minNights: number;
  maxNights: number;
  checkInTime: string;
  checkOutTime: string;
  price: string;
  currency: string;
  priceUnit: PriceUnit;
  taxPercent: string;
  paymentMode: PaymentMode;
  depositKind: 'fixed' | 'percent';
  deposit: string;
  requiresApproval: boolean;
  onlineBookable: boolean;
  cancelCutoffMinutes: number;
  fulfillment: 'IN_PERSON' | 'VIRTUAL';
  intakeFields: IntakeField[];
  links: ServiceLink[];
  active: boolean;
}

const BASE: Omit<ServiceDraft, 'model'> = {
  name: '',
  category: '',
  description: '',
  durationMinutes: 60,
  maxDurationMinutes: null,
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 0,
  slotIntervalMinutes: 15,
  minNoticeMinutes: 60,
  maxDaysAhead: 90,
  maxQuantity: 1,
  minNights: 1,
  maxNights: 30,
  checkInTime: '15:00',
  checkOutTime: '11:00',
  price: '0.00',
  currency: 'USD',
  priceUnit: 'FLAT',
  taxPercent: '0',
  paymentMode: 'PAY_ON_ARRIVAL',
  depositKind: 'percent',
  deposit: '',
  requiresApproval: false,
  onlineBookable: true,
  cancelCutoffMinutes: 1440,
  fulfillment: 'IN_PERSON',
  intakeFields: [],
  links: [],
  active: true,
};

/** Sensible defaults per booking model (spec §2). */
export function defaultDraft(model: ServiceModel, currency = 'USD'): ServiceDraft {
  const d: ServiceDraft = { ...BASE, model, currency };
  switch (model) {
    case 'TIME_SLOT':
      return { ...d, durationMinutes: 60, slotIntervalMinutes: 15, priceUnit: 'FLAT', price: '50.00' };
    case 'CAPACITY_SESSION':
      return { ...d, durationMinutes: 60, priceUnit: 'PER_PERSON', price: '20.00', maxQuantity: 4, cancelCutoffMinutes: 720 };
    case 'RESOURCE_WINDOW':
      return { ...d, durationMinutes: 60, maxDurationMinutes: 480, slotIntervalMinutes: 30, priceUnit: 'PER_UNIT_TIME', price: '12.00', maxQuantity: 4 };
    case 'NIGHTLY_STAY':
      return {
        ...d,
        durationMinutes: 1440,
        priceUnit: 'PER_NIGHT',
        price: '150.00',
        paymentMode: 'DEPOSIT',
        depositKind: 'percent',
        deposit: '20',
        maxQuantity: 3,
        minNights: 1,
        maxNights: 14,
        maxDaysAhead: 365,
        minNoticeMinutes: 0,
        cancelCutoffMinutes: 2880,
      };
  }
}

export const minorToMajor = (minor: number | null | undefined) => ((minor ?? 0) / 100).toFixed(2);

export function majorToMinor(text: string): number {
  const t = text.trim().replace(/,/g, '');
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return Number.NaN;
  return Math.round(Number(t) * 100);
}

export function draftFromService(s: Service): ServiceDraft {
  return {
    model: s.model,
    name: s.name,
    category: s.category ?? '',
    description: s.description ?? '',
    durationMinutes: s.durationMinutes,
    maxDurationMinutes: s.maxDurationMinutes ?? null,
    bufferBeforeMinutes: s.bufferBeforeMinutes ?? 0,
    bufferAfterMinutes: s.bufferAfterMinutes ?? 0,
    slotIntervalMinutes: s.slotIntervalMinutes ?? 15,
    minNoticeMinutes: s.minNoticeMinutes ?? 60,
    maxDaysAhead: s.maxDaysAhead ?? 90,
    maxQuantity: s.maxQuantity ?? 1,
    minNights: s.minNights ?? 1,
    maxNights: s.maxNights ?? 30,
    checkInTime: s.checkInTime ?? '15:00',
    checkOutTime: s.checkOutTime ?? '11:00',
    price: minorToMajor(s.priceMinor),
    currency: s.currency ?? 'USD',
    priceUnit: s.priceUnit,
    taxPercent: String((s.taxRateBps ?? 0) / 100),
    paymentMode: s.paymentMode,
    depositKind: s.depositPercent != null ? 'percent' : s.depositMinor != null ? 'fixed' : 'percent',
    deposit: s.depositPercent != null ? String(s.depositPercent) : s.depositMinor != null ? minorToMajor(s.depositMinor) : '',
    requiresApproval: !!s.requiresApproval,
    onlineBookable: s.onlineBookable !== false,
    cancelCutoffMinutes: s.cancelCutoffMinutes ?? 1440,
    fulfillment: s.fulfillment ?? 'IN_PERSON',
    intakeFields: s.intakeFields ?? [],
    links: (s.links ?? s.resources ?? []).map((l) => ({ resourceId: l.resourceId, role: l.role || 'primary' })),
    active: s.active !== false,
  };
}

/** Body for POST (with `model`) or PATCH (without). Links are saved separately via PUT /resources. */
export function draftToPayload(d: ServiceDraft, mode: 'create' | 'patch'): Record<string, unknown> {
  const taxBps = Math.round(Number(d.taxPercent || '0') * 100);
  const deposit = d.paymentMode === 'DEPOSIT' && d.deposit.trim() !== '';
  const body: Record<string, unknown> = {
    name: d.name.trim(),
    description: d.description.trim() || null,
    category: d.category.trim() || null,
    durationMinutes: d.durationMinutes,
    maxDurationMinutes: d.model === 'RESOURCE_WINDOW' ? d.maxDurationMinutes : null,
    bufferBeforeMinutes: d.bufferBeforeMinutes,
    bufferAfterMinutes: d.bufferAfterMinutes,
    slotIntervalMinutes: d.slotIntervalMinutes,
    priceMinor: majorToMinor(d.price),
    currency: d.currency,
    priceUnit: d.priceUnit,
    taxRateBps: Number.isFinite(taxBps) ? taxBps : Number.NaN,
    paymentMode: d.paymentMode,
    depositMinor: deposit && d.depositKind === 'fixed' ? majorToMinor(d.deposit) : null,
    depositPercent: deposit && d.depositKind === 'percent' ? Math.round(Number(d.deposit)) : null,
    requiresApproval: d.requiresApproval,
    maxQuantity: d.maxQuantity,
    minNights: d.minNights,
    maxNights: d.maxNights,
    checkInTime: d.checkInTime,
    checkOutTime: d.checkOutTime,
    minNoticeMinutes: d.minNoticeMinutes,
    maxDaysAhead: d.maxDaysAhead,
    cancelCutoffMinutes: d.cancelCutoffMinutes,
    fulfillment: d.fulfillment,
    intakeFields: d.intakeFields,
    onlineBookable: d.onlineBookable,
  };
  if (mode === 'create') body.model = d.model;
  else body.active = d.active;
  return body;
}

/** Map an API/zod path (payload field) to the draft field that shows the error. */
export function draftFieldFor(path: string): keyof ServiceDraft {
  const head = path.split('.')[0] ?? path;
  switch (head) {
    case 'priceMinor':
      return 'price';
    case 'taxRateBps':
      return 'taxPercent';
    case 'depositMinor':
    case 'depositPercent':
      return 'deposit';
    case 'links':
      return 'links';
    default:
      return head as keyof ServiceDraft;
  }
}

export const FIELD_TAB: Partial<Record<keyof ServiceDraft, ServiceTab>> = {
  name: 'general',
  category: 'general',
  description: 'general',
  model: 'general',
  fulfillment: 'general',
  durationMinutes: 'availability',
  maxDurationMinutes: 'availability',
  bufferBeforeMinutes: 'availability',
  bufferAfterMinutes: 'availability',
  slotIntervalMinutes: 'availability',
  minNoticeMinutes: 'availability',
  maxDaysAhead: 'availability',
  maxQuantity: 'availability',
  minNights: 'availability',
  maxNights: 'availability',
  checkInTime: 'availability',
  checkOutTime: 'availability',
  price: 'pricing',
  currency: 'pricing',
  priceUnit: 'pricing',
  taxPercent: 'pricing',
  paymentMode: 'pricing',
  deposit: 'pricing',
  links: 'resources',
  intakeFields: 'forms',
  requiresApproval: 'policies',
  onlineBookable: 'policies',
  cancelCutoffMinutes: 'policies',
};

export type FieldErrors = Partial<Record<keyof ServiceDraft | string, string>>;

/** Map `[{path, message}]` issues (zod or the API's VALIDATION_ERROR) to draft fields. */
export function issuesToErrors(issues: readonly { path: readonly PropertyKey[] | string; message: string }[]): FieldErrors {
  const out: FieldErrors = {};
  for (const i of issues) {
    const path = Array.isArray(i.path) ? i.path.map(String).join('.') : String(i.path);
    const key = draftFieldFor(path);
    if (!out[key]) out[key] = i.message;
  }
  return out;
}

/** Client validation with the shared zod schema plus money parsing. */
export function validateDraft(d: ServiceDraft, mode: 'create' | 'patch'): FieldErrors {
  const body = draftToPayload(d, mode);
  const errors: FieldErrors = {};
  if (Number.isNaN(body.priceMinor)) errors.price = 'Enter an amount like 25 or 25.50';
  if (Number.isNaN(body.taxRateBps) || Number(d.taxPercent) < 0 || Number(d.taxPercent) > 100) errors.taxPercent = 'Enter a percentage between 0 and 100';
  if (d.paymentMode === 'DEPOSIT') {
    if (!d.deposit.trim()) errors.deposit = 'Enter the deposit';
    else if (d.depositKind === 'fixed' && Number.isNaN(body.depositMinor)) errors.deposit = 'Enter an amount like 25 or 25.50';
    else if (d.depositKind === 'percent' && !(Number(d.deposit) >= 1 && Number(d.deposit) <= 100)) errors.deposit = 'Enter a percentage between 1 and 100';
  }
  const schema = mode === 'create' ? createServiceSchema : patchServiceSchema;
  const res = schema.safeParse(body);
  // Money messages above are friendlier than the schema's, so they win for the same field.
  return res.success ? errors : { ...issuesToErrors(res.error.issues), ...errors };
}

/** Errors that belong to one tab, so a step-by-step flow can check just the step being left. */
export function tabErrors(errors: FieldErrors, tab: ServiceTab): FieldErrors {
  return Object.fromEntries(Object.entries(errors).filter(([k, v]) => v && (FIELD_TAB[k as keyof ServiceDraft] ?? 'general') === tab));
}

export function errorTabs(errors: FieldErrors): Set<ServiceTab> {
  const tabs = new Set<ServiceTab>();
  for (const [k, v] of Object.entries(errors)) if (v) tabs.add(FIELD_TAB[k as keyof ServiceDraft] ?? 'general');
  return tabs;
}

export interface QuoteSample {
  quantity: number;
  durationMinutes?: number;
  nights?: number;
}

/** Live price preview (shared `quoteFor`); null while the price fields are invalid. */
export function previewQuote(d: ServiceDraft, sample: QuoteSample): Quote | null {
  const body = draftToPayload(d, 'create');
  const priceMinor = body.priceMinor as number;
  const taxRateBps = body.taxRateBps as number;
  if (!Number.isFinite(priceMinor) || !Number.isFinite(taxRateBps)) return null;
  const depositMinor = body.depositMinor as number | null;
  if (depositMinor != null && !Number.isFinite(depositMinor)) return null;
  const nights = Math.max(1, sample.nights ?? 1);
  return quoteFor(
    {
      priceMinor,
      currency: d.currency,
      priceUnit: d.priceUnit,
      taxRateBps,
      paymentMode: d.paymentMode,
      depositMinor,
      depositPercent: body.depositPercent as number | null,
      durationMinutes: Math.max(1, d.durationMinutes),
    },
    {
      quantity: sample.quantity,
      durationMinutes: sample.durationMinutes,
      nightly: d.priceUnit === 'PER_NIGHT' ? Array.from({ length: nights }, (_, i) => ({ date: String(i), priceMinor })) : undefined,
    },
  );
}

/** Suggested resource roles per model ("provider" + "room" for a medical check-up, etc.). */
/**
 * A "role" in the API is a requirement of the service: each booking takes one free resource per role
 * (e.g. one `provider` and one `room`). The UI never shows the key; it shows a requirement label.
 */
export const REQUIREMENT_PRESETS = ['provider', 'instructor', 'room', 'equipment'] as const;

/** Resource type that naturally fills a requirement (listed first); null = any type. */
export function preferredType(role: string): ResourceType | null {
  switch (role) {
    case 'provider':
    case 'instructor':
      return 'STAFF';
    case 'room':
      return 'ROOM';
    case 'equipment':
      return 'EQUIPMENT';
    default:
      return null;
  }
}

/** The type to list first for a requirement: the preset's type, else the one type its linked resources share. */
export function requirementType(role: string, links: readonly { role: string; resourceType?: ResourceType | null }[]): ResourceType | null {
  const preset = preferredType(role);
  if (preset) return preset;
  const types = new Set(links.filter((l) => l.role === role).map((l) => l.resourceType));
  const [only] = [...types];
  return types.size === 1 && only ? only : null;
}

/** i18n key under `serviceEditor.requirement` for known keys, otherwise null (use `humanizeRole`). */
export function requirementKey(role: string, model: ServiceModel): string | null {
  if (role === 'primary') return `primary.${model}`;
  return (REQUIREMENT_PRESETS as readonly string[]).includes(role) ? role : null;
}

export function humanizeRole(role: string): string {
  const s = role.replace(/_/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "Wash station" → "wash_station"; null when nothing usable is left. */
export function roleFromLabel(label: string): string | null {
  let r = label
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30);
  if (!r) return null;
  if (!/^[a-z]/.test(r)) r = `r_${r}`.slice(0, 30);
  return r;
}

export function suggestedRoles(model: ServiceModel): string[] {
  switch (model) {
    case 'TIME_SLOT':
      return ['provider', 'room', 'primary'];
    case 'CAPACITY_SESSION':
      return ['instructor', 'room', 'primary'];
    default:
      return ['primary'];
  }
}
