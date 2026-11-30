/**
 * Every API failure has the same envelope: { error: { code, message, details?, request_id } }.
 * `code` is stable (use it in your logic and as a translation key); `message` is a safe English fallback.
 */
export type TancoErrorCode =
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
  | 'ORIGIN_NOT_ALLOWED'
  | 'ACCOUNT_LOCKED'
  | 'PASSWORD_CHANGE_REQUIRED'
  | 'RATE_LIMITED'
  | 'WEBHOOK_SIGNATURE_INVALID'
  | 'INTERNAL_ERROR'
  | 'NETWORK_ERROR'
  | (string & {});

export class TancoApiError extends Error {
  readonly name = 'TancoApiError';
  constructor(
    readonly status: number,
    readonly code: TancoErrorCode,
    message: string,
    readonly details: Record<string, unknown> | undefined,
    readonly requestId: string | undefined,
    /** Seconds to wait before retrying (429 / 423), from Retry-After or details. */
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }

  /**
   * Safe to retry the same request (with the same Idempotency-Key): network errors, 5xx, and 429/423 after
   * `retryAfterSeconds`. 409/410 need a new choice (another slot, a new hold), never a blind retry.
   */
  get retryable(): boolean {
    return this.code === 'NETWORK_ERROR' || this.status >= 500 || this.status === 429 || this.status === 423;
  }

  /** `details.issues` of a VALIDATION_ERROR as { "guest.email": "Invalid email" }. */
  fieldErrors(): Record<string, string> {
    const issues = (this.details?.issues ?? []) as { path?: (string | number)[] | string; message?: string }[];
    const out: Record<string, string> = {};
    for (const i of issues) {
      const key = Array.isArray(i.path) ? i.path.join('.') : String(i.path ?? '');
      if (key && !out[key]) out[key] = i.message ?? 'Invalid value';
    }
    return out;
  }
}

export const isTancoError = (e: unknown, code?: TancoErrorCode): e is TancoApiError => e instanceof TancoApiError && (!code || e.code === code);
