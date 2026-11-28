import { execSync } from 'node:child_process';

/**
 * Creates a fresh test database per run (TEST_DB_NAME, default tanco_test) and migrates it.
 * Runs against local PostgreSQL, or the CI service container.
 */
export default function setup() {
  const db = process.env.TEST_DB_NAME ?? 'tanco_test';
  const host = process.env.PGHOST_TEST ?? 'localhost:5432';
  const owner = `postgresql://tanco:tanco@${host}`;
  process.env.DATABASE_URL = `${owner}/${db}`;
  process.env.APP_DATABASE_URL = `postgresql://tanco_app:tanco_app@${host}/${db}`;
  process.env.SYSTEM_DATABASE_URL = `postgresql://tanco_worker:tanco_worker@${host}/${db}`;
  execSync(`psql "${owner}/postgres" -qc "DROP DATABASE IF EXISTS ${db} WITH (FORCE)" -c "CREATE DATABASE ${db}"`, { stdio: 'inherit' });
  execSync('npx prisma migrate deploy', { stdio: 'pipe', env: process.env });
}
