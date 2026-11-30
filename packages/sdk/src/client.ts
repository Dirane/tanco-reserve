import { TancoApiError } from './errors';
import type {
  AdminResource,
  AdminService,
  Availability,
  Catalog,
  ConfirmInput,
  ConfirmResult,
  Hold,
  LoginResult,
  Page,
  PublicBooking,
  ServiceHoldInput,
  TableHoldInput,
  WaitlistJoinInput,
  WebhookDelivery,
  WebhookEndpoint,
} from './types';

export interface TancoClientOptions {
  /** API origin, e.g. https://api.example.com (local: http://localhost:3001). */
  baseUrl: string;
  /** Widget public key (pk_…). Optional; when sent it must belong to the tenant. Safe in browsers. */
  publicKey?: string;
  /** Staff access token for /v1/admin. Server-side only. Can be a function to refresh lazily. */
  accessToken?: string | (() => string | undefined | Promise<string | undefined>);
  /** Business to act on when the user belongs to several (X-Restaurant-Id). */
  restaurantId?: string;
  /** Custom fetch (tests, proxies). Defaults to globalThis.fetch. */
  fetch?: typeof fetch;
  /** Per-request timeout in ms (default 15 000). */
  timeoutMs?: number;
}

interface RequestOptions {
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  /** Write calls that create something take an Idempotency-Key; one is generated if omitted. */
  idempotencyKey?: string;
  admin?: boolean;
}

const newKey = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);

/**
 * Typed client for the Tanco Reserve API.
 *
 *   const tanco = new TancoClient({ baseUrl: 'http://localhost:3001' });
 *   const { services } = await tanco.public.catalog('luxe-hair-studio');
 *
 * Errors are thrown as TancoApiError (stable `code`, `requestId`, `retryable`, `retryAfterSeconds`).
 */
export class TancoClient {
  private readonly f: typeof fetch;
  constructor(private readonly opts: TancoClientOptions) {
    if (!opts.baseUrl) throw new Error('TancoClient: baseUrl is required');
    const f = opts.fetch ?? globalThis.fetch;
    if (!f) throw new Error('TancoClient: no fetch available; pass options.fetch');
    this.f = f.bind(globalThis);
  }

  /** Low-level call; prefer the typed helpers below. Returns `{ status, data }`. */
  async request<T>(method: string, path: string, o: RequestOptions = {}): Promise<{ status: number; data: T }> {
    const url = new URL(path, this.opts.baseUrl);
    for (const [k, v] of Object.entries(o.query ?? {})) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (o.body !== undefined) headers['Content-Type'] = 'application/json';
    if (o.idempotencyKey) headers['Idempotency-Key'] = o.idempotencyKey;
    if (path.startsWith('/v1/public') && this.opts.publicKey) headers['X-Tanco-Public-Key'] = this.opts.publicKey;
    if (o.admin) {
      const token = typeof this.opts.accessToken === 'function' ? await this.opts.accessToken() : this.opts.accessToken;
      if (token) headers.Authorization = `Bearer ${token}`;
      if (this.opts.restaurantId) headers['X-Restaurant-Id'] = this.opts.restaurantId;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.opts.timeoutMs ?? 15_000);
    let res: Response;
    try {
      res = await this.f(url, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body), signal: ctrl.signal });
    } catch (e) {
      throw new TancoApiError(0, 'NETWORK_ERROR', e instanceof Error ? e.message : 'Network error', undefined, undefined);
    } finally {
      clearTimeout(timer);
    }
    const text = res.status === 204 ? '' : await res.text();
    const json = text ? safeJson(text) : undefined;
    if (!res.ok) {
      const err = (json as { error?: { code?: string; message?: string; details?: Record<string, unknown>; request_id?: string } } | undefined)?.error;
      const retryHeader = Number(res.headers.get('Retry-After'));
      const retry = Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : (err?.details?.retry_after_seconds as number | undefined);
      throw new TancoApiError(res.status, err?.code ?? 'INTERNAL_ERROR', err?.message ?? res.statusText, err?.details, err?.request_id ?? res.headers.get('X-Request-Id') ?? undefined, retry);
    }
    return { status: res.status, data: json as T };
  }

  private get = <T>(path: string, query?: RequestOptions['query'], admin = false) => this.request<T>('GET', path, { query, admin }).then((r) => r.data);
  private send = <T>(method: string, path: string, body?: unknown, extra: Omit<RequestOptions, 'body'> = {}) => this.request<T>(method, path, { ...extra, body }).then((r) => r.data);

  /** Customer-facing booking API (snake_case). Safe to call from a browser. */
  readonly public = {
    catalog: (tenant: string) => this.get<Catalog>(`/v1/public/tenants/${encodeURIComponent(tenant)}/catalog`),
    /** Restaurant tables: slots for a party size on a date. */
    tableAvailability: (q: { tenant: string; date: string; party_size: number; area_id?: string }) => this.get<Availability>('/v1/public/availability', q),
    /** Appointments, classes and rentals: slots for one service on a date. */
    serviceAvailability: (serviceId: string, q: { tenant: string; date: string; quantity?: number; duration_minutes?: number; resource_id?: string }) =>
      this.get<Availability>(`/v1/public/services/${encodeURIComponent(serviceId)}/availability`, q),
    sessions: (serviceId: string, q: { tenant: string; from?: string; to?: string; quantity?: number }) => this.get<Record<string, unknown>>(`/v1/public/services/${encodeURIComponent(serviceId)}/sessions`, q),
    stayCalendar: (serviceId: string, q: { tenant: string; from: string; days?: number }) =>
      this.get<{ days: { date: string; rooms_left: number; price_minor: number; arrival_allowed: boolean }[] }>(`/v1/public/services/${encodeURIComponent(serviceId)}/stay-calendar`, q),
    /** Reserve a slot for 7 minutes (15 when paying). Idempotent: the same key replays the same hold. */
    hold: (input: TableHoldInput | ServiceHoldInput, idempotencyKey: string = newKey()) => this.send<Hold>('POST', '/v1/public/booking-holds', input, { idempotencyKey }),
    /**
     * Turn a hold into a booking. `paymentPending` is true (HTTP 202) when a deposit or prepayment is due:
     * send the customer to `checkout_url`; the booking confirms when the payment webhook arrives.
     */
    confirm: async (input: ConfirmInput, idempotencyKey: string = newKey()) => {
      const { status, data } = await this.request<ConfirmResult>('POST', '/v1/public/bookings', { body: input, idempotencyKey });
      return { ...data, paymentPending: status === 202 };
    },
    booking: (manageToken: string) => this.get<PublicBooking & Record<string, unknown>>(`/v1/public/bookings/${encodeURIComponent(manageToken)}`),
    reschedule: (manageToken: string, input: { start: string; party_size?: number }, idempotencyKey: string = newKey()) =>
      this.send<Record<string, unknown>>('POST', `/v1/public/bookings/${encodeURIComponent(manageToken)}/reschedule`, input, { idempotencyKey }),
    cancel: (manageToken: string, input: { reason?: string } = {}) => this.send<Record<string, unknown>>('POST', `/v1/public/bookings/${encodeURIComponent(manageToken)}/cancel`, input),
    /** "Find my booking": always 202; emails the manage links of upcoming bookings (no account enumeration). */
    requestBookingLinks: (input: { tenant: string; email: string }) => this.send<{ status: 'requested' }>('POST', '/v1/public/booking-lookups', input),
    joinWaitlist: (input: WaitlistJoinInput) => this.send<Record<string, unknown>>('POST', '/v1/public/waitlist', input),
    waitlistStatus: (token: string) => this.get<Record<string, unknown>>(`/v1/public/waitlist/${encodeURIComponent(token)}`),
  };

  /** Staff/admin API (camelCase). Needs an access token: keep it server-side. */
  readonly admin = {
    /** Returns `{ accessToken }`, or `{ mfaRequired, challengeId }` when the account uses MFA (then call `verifyMfa`). */
    login: (email: string, password: string) => this.send<LoginResult>('POST', '/v1/auth/login', { email, password }),
    verifyMfa: (challengeId: string, code: string) => this.send<LoginResult>('POST', '/v1/auth/mfa/verify', { challengeId, code }),
    restaurant: () => this.get<Record<string, unknown>>('/v1/admin/restaurant', undefined, true),
    bookings: (q: { date?: string; from?: string; to?: string; status?: string; q?: string; cursor?: string; limit?: number } = {}) =>
      this.get<Page<Record<string, unknown>>>('/v1/admin/bookings', q, true),
    services: () => this.get<Page<AdminService>>('/v1/admin/services', { includeInactive: 'true' }, true),
    createService: (input: Record<string, unknown>) => this.send<AdminService>('POST', '/v1/admin/services', input, { admin: true }),
    updateService: (id: string, input: Record<string, unknown>) => this.send<AdminService>('PATCH', `/v1/admin/services/${encodeURIComponent(id)}`, input, { admin: true }),
    /** Replace the resources a service needs: each distinct `role` is one requirement ("any one of"). */
    setServiceResources: (id: string, links: { resourceId: string; role: string }[]) =>
      this.send<Record<string, unknown>>('PUT', `/v1/admin/services/${encodeURIComponent(id)}/resources`, { links }, { admin: true }),
    resources: () => this.get<Page<AdminResource>>('/v1/admin/resources', undefined, true),
    createResource: (input: { type: string; name: string; description?: string | null; capacity?: number; color?: string | null }) =>
      this.send<AdminResource>('POST', '/v1/admin/resources', input, { admin: true }),
    bookingReport: (q: { from: string; to: string }) => this.get<Record<string, unknown>>('/v1/admin/reports/bookings', q, true),
    webhookEndpoints: () => this.get<Page<WebhookEndpoint>>('/v1/admin/webhook-endpoints', undefined, true),
    /** The response includes `secret` once. Store it to verify deliveries (see `@tanco/sdk/webhooks`). */
    createWebhookEndpoint: (input: { url: string; events: string[]; description?: string }) => this.send<WebhookEndpoint>('POST', '/v1/admin/webhook-endpoints', input, { admin: true }),
    rotateWebhookSecret: (id: string) => this.send<WebhookEndpoint>('POST', `/v1/admin/webhook-endpoints/${encodeURIComponent(id)}/rotate-secret`, {}, { admin: true }),
    sendTestWebhook: (id: string) => this.send<Record<string, unknown>>('POST', `/v1/admin/webhook-endpoints/${encodeURIComponent(id)}/test`, {}, { admin: true }),
    webhookDeliveries: (id: string) => this.get<Page<WebhookDelivery>>(`/v1/admin/webhook-endpoints/${encodeURIComponent(id)}/deliveries`, undefined, true),
    replayDelivery: (deliveryId: string) => this.send<WebhookDelivery>('POST', `/v1/admin/webhook-deliveries/${encodeURIComponent(deliveryId)}/replay`, {}, { admin: true }),
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
