import { describe, expect, it } from 'vitest';
import { ThrottlerException } from '@nestjs/throttler';
import { AllExceptionsFilter } from '../src/common/http-exception.filter';
import { Errors } from '../src/common/errors';

/** Spec §16 error contract: stable code, safe message, request id (correlation), retry guidance. */
function run(exception: unknown, preset: Record<string, string> = {}) {
  const headers: Record<string, string> = { ...preset };
  let status = 0;
  let body: { error: { code: string; message: string; details?: Record<string, unknown>; request_id?: string } } | undefined;
  const res = {
    getHeader: (k: string) => headers[k],
    setHeader: (k: string, v: string) => void (headers[k] = v),
    status(s: number) {
      status = s;
      return this;
    },
    json(b: typeof body) {
      body = b;
      return this;
    },
  };
  const host = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ id: 'req-1', url: '/x' }) }) };
  new AllExceptionsFilter().catch(exception, host as never);
  return { status, body: body!, headers };
}

describe('error envelope', () => {
  it('429 carries Retry-After in the header and as details.retry_after_seconds', () => {
    const r = run(new ThrottlerException(), { 'Retry-After': '120' });
    expect(r.status).toBe(429);
    expect(r.body.error).toMatchObject({ code: 'RATE_LIMITED', details: { retry_after_seconds: 120 }, request_id: 'req-1' });
  });

  it('domain errors with a retry hint also set Retry-After', () => {
    const r = run(Errors.accountLocked(90));
    expect(r.status).toBe(423);
    expect(r.headers['Retry-After']).toBe('90');
  });

  it('spec codes keep their HTTP statuses', () => {
    expect(run(Errors.slotUnavailable()).status).toBe(409);
    expect(run(Errors.holdExpired()).status).toBe(410);
    expect(run(Errors.policy('x')).status).toBe(422);
    expect(run(Errors.tenantDisabled()).body.error.code).toBe('TENANT_DISABLED');
    expect(run(new Error('db password in stack')).body.error).toEqual({ code: 'INTERNAL_ERROR', message: 'Something went wrong', request_id: 'req-1' });
  });
});
