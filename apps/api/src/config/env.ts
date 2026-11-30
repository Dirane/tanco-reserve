import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(3001),
  DATABASE_URL: z.string().url(),
  APP_DATABASE_URL: z.string().url(),
  SYSTEM_DATABASE_URL: z.string().url(),
  WEB_ORIGIN: z.string().default('http://localhost:3000'),
  PUBLIC_BOOKING_URL: z.string().default('http://localhost:3000'),
  API_PUBLIC_URL: z.string().default('http://localhost:3001'),
  JWT_SECRET: z.string().min(32),
  ENCRYPTION_KEY: z.string().regex(/^[0-9a-f]{64}$/i, '32-byte hex key'),
  AUTH_MODE: z.enum(['simulated', 'oidc']).default('simulated'),
  PAYMENT_MODE: z.enum(['simulated', 'stripe']).default('simulated'),
  EMAIL_MODE: z.enum(['simulated', 'smtp', 'ses']).default('simulated'),
  SMS_MODE: z.enum(['simulated', 'twilio']).default('simulated'),
  CALENDAR_MODE: z.enum(['ics', 'google']).default('ics'),
  OIDC_ISSUER: z.string().optional(),
  OIDC_AUDIENCE: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  SIM_PAYMENT_WEBHOOK_SECRET: z.string().default('whsec_sim_dev_only'),
  SMTP_URL: z.string().optional(),
  SES_REGION: z.string().default('us-east-1'),
  EMAIL_FROM: z.string().default('Tanco Reserve <bookings@example.com>'),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_FROM: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_REDIRECT_URI: z.string().optional(),
  SENTRY_DSN: z.string().optional(),
  /** Reject new passwords found in breach corpora (Pwned Passwords k-anonymity API). "off" = local blocklist only. */
  PASSWORD_BREACH_CHECK: z.enum(['off', 'pwned']).default('off'),
  /** Allow outbound webhooks to private/loopback addresses (SSRF guard). Defaults to true outside production. */
  WEBHOOK_ALLOW_PRIVATE: z.enum(['true', 'false']).optional(),
  LOGIN_MAX_FAILURES: z.coerce.number().int().min(3).max(50).default(5),
  LOGIN_LOCK_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  /** Production refuses simulated auth/payments unless this is set (staging demos only). */
  ALLOW_SIMULATED_INTEGRATIONS: z.enum(['true', 'false']).default('false'),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

/** Validated environment. Fails fast at boot with a readable message. */
export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(
    Object.fromEntries(Object.entries(process.env).map(([k, v]) => [k, v === '' ? undefined : v])),
  );
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  if (parsed.data.NODE_ENV === 'production') {
    // Fail fast on unsafe production configuration.
    const prodIssues: string[] = [];
    if (parsed.data.JWT_SECRET.length < 48) prodIssues.push('JWT_SECRET must be at least 48 characters in production');
    if (!parsed.data.WEB_ORIGIN.startsWith('https://')) prodIssues.push('WEB_ORIGIN must be https in production');
    if (!parsed.data.PUBLIC_BOOKING_URL.startsWith('https://')) prodIssues.push('PUBLIC_BOOKING_URL must be https in production');
    const simulated = (['AUTH_MODE', 'PAYMENT_MODE'] as const).filter((k) => parsed.data[k] === 'simulated');
    if (simulated.length && parsed.data.ALLOW_SIMULATED_INTEGRATIONS !== 'true')
      prodIssues.push(`${simulated.join(' and ')} simulated in production: connect the real provider, or set ALLOW_SIMULATED_INTEGRATIONS=true for a staging demo`);
    if (parsed.data.PAYMENT_MODE === 'stripe' && (!parsed.data.STRIPE_SECRET_KEY || !parsed.data.STRIPE_WEBHOOK_SECRET))
      prodIssues.push('PAYMENT_MODE=stripe needs STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET');
    if (parsed.data.AUTH_MODE === 'oidc' && (!parsed.data.OIDC_ISSUER || !parsed.data.OIDC_AUDIENCE)) prodIssues.push('AUTH_MODE=oidc needs OIDC_ISSUER and OIDC_AUDIENCE');
    if (/^0+$/.test(parsed.data.ENCRYPTION_KEY)) prodIssues.push('ENCRYPTION_KEY must not be the all-zero development key');
    if (prodIssues.length) throw new Error(`Invalid production configuration:\n  ${prodIssues.join('\n  ')}`);
  }
  cached = parsed.data;
  return cached;
}

/** For tests that change process.env between runs. */
export function resetEnvCache() {
  cached = undefined;
}
