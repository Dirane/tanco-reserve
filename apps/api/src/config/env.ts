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
  cached = parsed.data;
  return cached;
}

/** For tests that change process.env between runs. */
export function resetEnvCache() {
  cached = undefined;
}
