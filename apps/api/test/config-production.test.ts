import './helpers/env';
import { afterEach, describe, expect, it } from 'vitest';
import { env, resetEnvCache } from '../src/config/env';

/** Production fail-fast rules (docs/operations.md §2): unsafe configuration must refuse to boot. */
const saved = { ...process.env };
const prod = (over: Record<string, string | undefined>) => {
  const all: Record<string, string | undefined> = {
    NODE_ENV: 'production',
    JWT_SECRET: 'p'.repeat(64),
    ENCRYPTION_KEY: 'ab'.repeat(32),
    WEB_ORIGIN: 'https://app.example.com',
    PUBLIC_BOOKING_URL: 'https://book.example.com',
    AUTH_MODE: 'oidc',
    OIDC_ISSUER: 'https://id.example.com/',
    OIDC_AUDIENCE: 'tanco',
    PAYMENT_MODE: 'stripe',
    STRIPE_SECRET_KEY: 'sk_live_x',
    STRIPE_WEBHOOK_SECRET: 'whsec_x',
    ALLOW_SIMULATED_INTEGRATIONS: undefined,
    ...over,
  };
  for (const [k, v] of Object.entries(all)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEnvCache();
  return () => env();
};

afterEach(() => {
  process.env = { ...saved };
  resetEnvCache();
});

describe('production configuration guard', () => {
  it('accepts a complete production configuration', () => {
    expect(prod({})().NODE_ENV).toBe('production');
  });
  it.each([
    ['short JWT secret', { JWT_SECRET: 'x'.repeat(40) }, /JWT_SECRET/],
    ['http origins', { WEB_ORIGIN: 'http://app.example.com' }, /WEB_ORIGIN must be https/],
    ['all-zero encryption key', { ENCRYPTION_KEY: '0'.repeat(64) }, /ENCRYPTION_KEY/],
    ['simulated payments', { PAYMENT_MODE: 'simulated' }, /PAYMENT_MODE simulated/],
    ['simulated auth', { AUTH_MODE: 'simulated' }, /AUTH_MODE simulated/],
    ['stripe without keys', { STRIPE_SECRET_KEY: undefined }, /STRIPE_SECRET_KEY/],
    ['oidc without issuer', { OIDC_ISSUER: undefined }, /OIDC_ISSUER/],
  ])('refuses %s', (_label, over, msg) => {
    expect(prod(over as Record<string, string | undefined>)).toThrow(msg);
  });
  it('allows simulated integrations only when explicitly opted in (staging demo)', () => {
    expect(prod({ AUTH_MODE: 'simulated', PAYMENT_MODE: 'simulated', ALLOW_SIMULATED_INTEGRATIONS: 'true' })().PAYMENT_MODE).toBe('simulated');
  });
});
