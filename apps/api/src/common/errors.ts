import { HttpStatus } from '@nestjs/common';
import type { ErrorCode } from '@tanco/shared';

/** Domain error rendered as { error: { code, message, details, request_id } }. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly status: number,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const Errors = {
  validation: (details: unknown) =>
    new AppError('VALIDATION_ERROR', HttpStatus.BAD_REQUEST, 'Request validation failed', { issues: details }),
  unauthenticated: (msg = 'Authentication required') => new AppError('UNAUTHENTICATED', 401, msg),
  forbidden: (msg = 'You do not have permission to do this') => new AppError('FORBIDDEN', 403, msg),
  notFound: (what = 'Resource') => new AppError('NOT_FOUND', 404, `${what} not found`),
  slotUnavailable: (details?: Record<string, unknown>) =>
    new AppError('SLOT_UNAVAILABLE', 409, 'That time was just taken', details),
  holdExpired: () => new AppError('HOLD_EXPIRED', 410, 'Your hold expired'),
  policy: (message: string, details?: Record<string, unknown>) =>
    new AppError('POLICY_VIOLATION', 422, message, details),
  invalidTransition: (from: string, to: string) =>
    new AppError('INVALID_TRANSITION', 409, `Cannot change status from ${from} to ${to}`, { from, to }),
  idempotencyConflict: () =>
    new AppError('IDEMPOTENCY_CONFLICT', 422, 'Idempotency-Key reused with a different request body'),
  notLive: () => new AppError('RESTAURANT_NOT_LIVE', 403, 'This business is not taking online bookings yet'),
  /** Spec §16: a tenant suspended by the platform (abuse, billing, compliance). Nothing public is served. */
  tenantDisabled: () => new AppError('TENANT_DISABLED', 403, 'This business is not available'),
  badSignature: () => new AppError('WEBHOOK_SIGNATURE_INVALID', 400, 'Invalid webhook signature'),
  originNotAllowed: () =>
    new AppError('ORIGIN_NOT_ALLOWED', 403, 'This website is not allowed to use this booking widget'),
  accountLocked: (retryAfterSeconds: number) =>
    new AppError('ACCOUNT_LOCKED', 423, 'Too many failed sign-in attempts, try again later', { retry_after_seconds: retryAfterSeconds }),
  passwordChangeRequired: () =>
    new AppError('PASSWORD_CHANGE_REQUIRED', 403, 'Please set a new password before continuing'),
};
