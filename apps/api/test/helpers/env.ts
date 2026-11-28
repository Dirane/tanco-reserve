/** Test environment, imported first by every test file. */
const db = process.env.TEST_DB_NAME ?? 'tanco_test';
const host = process.env.PGHOST_TEST ?? 'localhost:5432';
Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: `postgresql://tanco:tanco@${host}/${db}`,
  APP_DATABASE_URL: `postgresql://tanco_app:tanco_app@${host}/${db}`,
  SYSTEM_DATABASE_URL: `postgresql://tanco_worker:tanco_worker@${host}/${db}`,
  JWT_SECRET: 'test-secret-test-secret-test-secret-1234',
  ENCRYPTION_KEY: 'a'.repeat(64),
  WEB_ORIGIN: 'http://localhost:3000',
  PUBLIC_BOOKING_URL: 'http://localhost:3000',
  API_PUBLIC_URL: 'http://localhost:3001',
  AUTH_MODE: 'simulated',
  PAYMENT_MODE: 'simulated',
  EMAIL_MODE: 'simulated',
  SMS_MODE: 'simulated',
  CALENDAR_MODE: 'ics',
  SIM_PAYMENT_WEBHOOK_SECRET: 'whsec_test',
});
export {};
