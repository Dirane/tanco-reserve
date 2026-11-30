/**
 * Typed fetch client for the Tanco Reserve API (docs/api-contract.md).
 * - Converts the error envelope into ApiError (with a stable `code`).
 * - Admin calls carry `Authorization` and (when chosen) `X-Restaurant-Id`.
 * - Widget calls carry `X-Tanco-Public-Key` when the page was opened with `?pk=`.
 */
export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001').replace(/\/$/, '');

export type ApiErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'SLOT_UNAVAILABLE'
  | 'HOLD_EXPIRED'
  | 'POLICY_VIOLATION'
  | 'INVALID_TRANSITION'
  | 'IDEMPOTENCY_CONFLICT'
  | 'RESTAURANT_NOT_LIVE'
  | 'TENANT_DISABLED'
  | 'RATE_LIMITED'
  | 'WEBHOOK_SIGNATURE_INVALID'
  | 'INTERNAL_ERROR'
  | 'NETWORK_ERROR'
  | (string & {});

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ApiErrorCode,
    message: string,
    public readonly details: Record<string, unknown> = {},
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** `details.issues` from VALIDATION_ERROR as a { path: message } map. */
  fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {};
    const issues = this.details.issues;
    if (Array.isArray(issues)) {
      for (const issue of issues as { path?: unknown; message?: string }[]) {
        const path = Array.isArray(issue.path) ? issue.path.join('.') : String(issue.path ?? '');
        if (path && !out[path]) out[path] = issue.message ?? 'Invalid value';
      }
    }
    return out;
  }
}

export function isApiError(e: unknown, code?: ApiErrorCode): e is ApiError {
  return e instanceof ApiError && (code === undefined || e.code === code);
}

/* ---- Request context set by the auth provider / embed shell ---- */
const ctx: { token: string | null; restaurantId: string | null; publicKey: string | null; onUnauthorized?: () => void } = {
  token: null,
  restaurantId: null,
  publicKey: null,
};

export function setAuthContext(token: string | null, restaurantId: string | null) {
  ctx.token = token;
  ctx.restaurantId = restaurantId;
}
export function setUnauthorizedHandler(fn: (() => void) | undefined) {
  ctx.onUnauthorized = fn;
}
export function setPublicKey(pk: string | null) {
  ctx.publicKey = pk;
}
export function getAuthHeaders(): Record<string, string> {
  const h: Record<string, string> = {};
  if (ctx.token) h.Authorization = `Bearer ${ctx.token}`;
  if (ctx.restaurantId) h['X-Restaurant-Id'] = ctx.restaurantId;
  return h;
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

type Query = Record<string, string | number | boolean | null | undefined>;

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Query;
  idempotencyKey?: string;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

export function buildUrl(path: string, query?: Query): string {
  const url = new URL(`${API_URL}${path}`);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

export async function apiFetch<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const isAdmin = path.startsWith('/v1/admin') || path.startsWith('/v1/auth') || path.startsWith('/v1/platform');
  const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
  if (isAdmin) Object.assign(headers, getAuthHeaders());
  if (path.startsWith('/v1/public') && ctx.publicKey) headers['X-Tanco-Public-Key'] = ctx.publicKey;

  let res: Response;
  try {
    res = await fetch(buildUrl(path, opts.query), {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
      cache: 'no-store',
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new ApiError(0, 'NETWORK_ERROR', 'We could not reach the server. Check your connection and try again.');
  }

  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let data: unknown = undefined;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    const env = (data as { error?: { code?: string; message?: string; details?: Record<string, unknown>; request_id?: string } })?.error;
    const err = new ApiError(
      res.status,
      env?.code ?? (res.status === 404 ? 'NOT_FOUND' : 'INTERNAL_ERROR'),
      env?.message ?? res.statusText ?? 'Request failed',
      env?.details ?? {},
      env?.request_id ?? res.headers.get('x-request-id') ?? undefined,
    );
    if (res.status === 401 && isAdmin && !path.startsWith('/v1/auth/login') && !path.startsWith('/v1/auth/mfa')) {
      ctx.onUnauthorized?.();
    }
    throw err;
  }
  return data as T;
}

/** Download a file from an authenticated endpoint (e.g. CSV export). */
export async function downloadAuthed(path: string, query: Query, filename: string): Promise<void> {
  const res = await fetch(buildUrl(path, query), { headers: getAuthHeaders() });
  if (!res.ok) throw new ApiError(res.status, 'INTERNAL_ERROR', 'Download failed');
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

/** Public origin of the booking pages (used for links, snippets and previews). */
export const BOOKING_URL = (process.env.NEXT_PUBLIC_BOOKING_URL ?? 'http://localhost:3000').replace(/\/$/, '');
