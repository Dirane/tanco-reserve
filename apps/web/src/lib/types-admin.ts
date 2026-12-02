/**
 * Admin API types for the universal (multi-industry) dashboard — docs/universal-design.md §3, §7.
 * camelCase, mirroring the data model. Fields marked optional are tolerated as missing so the UI
 * keeps working while the API fills them in.
 */
import type {
  BookingModel,
  Industry,
  IntakeField,
  PaymentMode,
  PriceUnit,
  Quote,
  ReservationStatus,
  ResourceType,
  Role,
  ServiceModel,
  WaitlistStatus,
} from '@tanco/shared';
import type { AdminBooking, Membership, Tenant } from './types';

export type { BookingModel, Industry, IntakeField, PaymentMode, PriceUnit, Quote, ResourceType, ServiceModel, WaitlistStatus };

/** Tenant (tenant) row with the Phase 2 `industry` column. */
export type UniversalTenant = Omit<Tenant, 'setup'> & {
  industry?: Industry | string | null;
  currency?: string | null;
  /** Restaurants: hasTables/hasPeriods/hasRules. Service businesses: hasServices/hasResources/hasBookableService. */
  setup: Partial<Record<'hasTables' | 'hasPeriods' | 'hasRules' | 'hasServices' | 'hasResources' | 'hasBookableService' | 'hasPlan', boolean>>;
};

export interface ServiceLink {
  resourceId: string;
  role: string;
  resourceName?: string;
  resourceType?: ResourceType;
}

export interface Service {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  model: ServiceModel;
  durationMinutes: number;
  maxDurationMinutes: number | null;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  slotIntervalMinutes: number;
  priceMinor: number;
  currency: string;
  priceUnit: PriceUnit;
  taxRateBps: number;
  paymentMode: PaymentMode;
  depositMinor: number | null;
  depositPercent: number | null;
  requiresApproval: boolean;
  maxQuantity: number;
  minNights: number;
  maxNights: number;
  checkInTime: string;
  checkOutTime: string;
  minNoticeMinutes: number;
  maxDaysAhead: number;
  cancelCutoffMinutes: number;
  fulfillment: 'IN_PERSON' | 'VIRTUAL';
  intakeFields: IntakeField[];
  onlineBookable: boolean;
  active: boolean;
  sortOrder: number;
  revision?: number;
  /** Resource links (`PUT /services/{id}/resources`). Either name is accepted. */
  links?: ServiceLink[];
  resources?: ServiceLink[];
}

export interface ResourceHoursRow {
  weekday: number;
  startTime: string;
  endTime: string;
}

export interface Resource {
  id: string;
  type: ResourceType;
  name: string;
  description: string | null;
  userId: string | null;
  capacity: number;
  attributes: Record<string, string | number | boolean>;
  color: string | null;
  active: boolean;
  sortOrder: number;
  /** Weekly hours; empty / missing = follows business hours. */
  hours?: ResourceHoursRow[];
}

export interface AffectedBooking {
  id: string;
  reference?: string;
  guestName?: string | null;
  guest?: { name: string; email?: string | null; phone?: string | null } | null;
  quantity?: number;
  start: string;
  end?: string;
  status?: ReservationStatus;
  serviceName?: string | null;
  resourceName?: string | null;
}

export interface Blackout {
  id: string;
  resourceId: string | null;
  resourceName?: string | null;
  startAt: string;
  endAt: string;
  reason: string | null;
  createdAt?: string;
}

export type BlackoutCreateResponse = Blackout & { blackout?: Blackout; affectedBookings?: AffectedBooking[] };

export interface AdminSession {
  id: string;
  serviceId: string;
  serviceName?: string;
  resourceId: string | null;
  resourceName?: string | null;
  startAt: string;
  endAt: string;
  capacity: number;
  /** Seats taken by active bookings. */
  booked?: number;
  status: 'SCHEDULED' | 'CANCELLED';
  note: string | null;
  seriesId?: string | null;
}

export type BulkProblem = string | { date?: string; startAt?: string; reason?: string; message?: string };
export interface BulkSessionsResponse {
  seriesId?: string;
  created?: AdminSession[] | number;
  items?: AdminSession[];
  count?: number;
  /** 409 details: conflicting local dates. */
  conflicts?: BulkProblem[];
  /** 200 body: dates skipped (DST_GAP, CLOSED). */
  skipped?: BulkProblem[];
}

export interface RateRow {
  date: string;
  priceMinor: number | null;
}

export interface RatesResponse {
  serviceId?: string;
  currency?: string;
  basePriceMinor?: number;
  rates?: RateRow[];
  items?: RateRow[];
  days?: (RateRow & { basePriceMinor?: number; overridden?: boolean })[];
}

/** AdminBooking with the universal fields (§7 Bookings). */
export type UniversalBooking = AdminBooking & {
  model?: BookingModel;
  serviceId?: string | null;
  serviceName?: string | null;
  sessionId?: string | null;
  resources?: { id?: string; resourceId?: string; name: string; type?: ResourceType; role?: string }[];
  quantity?: number;
  durationMinutes?: number | null;
  checkIn?: string | null;
  checkOut?: string | null;
  quote?: Quote | null;
  customFields?: Record<string, string | number | boolean> | null;
  approvalExpiresAt?: string | null;
  rejectReason?: string | null;
  checkedInAt?: string | null;
};

export interface WaitlistEntry {
  id: string;
  serviceId: string | null;
  serviceName?: string | null;
  sessionId: string | null;
  sessionStartAt?: string | null;
  date: string;
  partySize: number;
  preferredFrom: string | null;
  preferredTo: string | null;
  name: string;
  email: string | null;
  phone: string | null;
  note: string | null;
  status: WaitlistStatus;
  offerExpiresAt: string | null;
  offerReservationId?: string | null;
  position?: number;
  createdAt: string;
}

/** GET /v1/admin/industry-templates item (shared `industryTemplateSummaries`). */
export interface IndustryTemplate {
  industry: Industry;
  version?: string;
  label: string;
  description: string;
  models?: (ServiceModel | 'TABLE_PARTY')[];
  tableTemplate?: string | null;
  businessHours?: { weekdays: number[]; startTime: string; endTime: string }[];
  services?: { name: string; model: ServiceModel; durationMinutes?: number; priceMinor?: number; priceUnit?: PriceUnit; paymentMode?: PaymentMode; requiresApproval?: boolean; roles?: string[]; sessionsPerWeek?: number }[];
  resources?: { name: string; type: ResourceType }[];
}

export interface IndustrySetupResult {
  industry: string;
  tableTemplate: string | null;
  next?: string;
  resources?: unknown[];
  services?: unknown[];
  sessions?: number;
  rateOverrides?: number;
}

export interface WebhookEndpoint {
  id: string;
  url: string;
  description: string | null;
  events: string[];
  active: boolean;
  createdAt: string;
  /** Plain secret: only on create and rotate. */
  secret?: string;
}

export type WebhookDeliveryStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'DEAD';

export interface WebhookDelivery {
  id: string;
  endpointId: string;
  eventId: string;
  eventType: string;
  status: WebhookDeliveryStatus;
  attempts: number;
  lastStatusCode: number | null;
  lastError: string | null;
  nextAttemptAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
}

export interface ServiceReportRow {
  serviceId: string | null;
  serviceName: string | null;
  bookings: number;
  quantity?: number;
  covers?: number;
  cancellations?: number;
  noShows?: number;
  revenueMinor?: number;
  currency?: string;
}

export interface UniversalReportExtras {
  byService?: ServiceReportRow[];
  cancellationRate?: number;
  noShowRate?: number;
  avgLeadTimeHours?: number | null;
}

/** `/v1/auth/me` with Phase 2 additions. */
export interface MeResponse {
  user: { id: string; email: string; name: string; mustChangePassword?: boolean };
  memberships: (Membership & { industry?: string | null; status?: string })[];
  mustChangePassword?: boolean;
}

export type { Role };
