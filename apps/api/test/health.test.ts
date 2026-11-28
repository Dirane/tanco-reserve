import './helpers/env';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { bootApp } from './helpers/app';

describe('health', () => {
  let app: INestApplication;
  beforeAll(async () => (app = await bootApp()));
  afterAll(async () => app.close());

  it('GET /health is ok and sets security headers and a request id', async () => {
    const r = await request(app.getHttpServer()).get('/health').expect(200);
    expect(r.body.status).toBe('ok');
    expect(r.headers['x-request-id']).toBeTruthy();
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-powered-by']).toBeUndefined();
  });

  it('GET /ready reports database and simulated integrations', async () => {
    const r = await request(app.getHttpServer()).get('/ready').expect(200);
    expect(r.body).toMatchObject({ database: 'ok', integrations: { payment: 'simulated', email: 'simulated' } });
  });

  it('unknown route returns the error envelope', async () => {
    const r = await request(app.getHttpServer()).get('/nope').expect(404);
    expect(r.body.error.code).toBe('NOT_FOUND');
    expect(r.body.error.request_id).toBeTruthy();
  });
});
