import './helpers/env';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { SimulatedEmailSender } from '../src/integrations/email/simulated-email.sender';
import { SimulatedSmsProvider } from '../src/integrations/sms/simulated-sms.provider';
import { resetEnvCache } from '../src/config/env';

describe('Dev API', () => {
  let app: INestApplication;
  beforeAll(async () => (app = await bootApp()));
  afterAll(async () => {
    await app.close();
    await ownerDb.$disconnect();
  });
  beforeEach(resetDb);
  afterEach(() => {
    process.env.NODE_ENV = 'test';
    process.env.EMAIL_MODE = 'simulated';
    process.env.SMS_MODE = 'simulated';
    resetEnvCache();
  });

  const http = () => request(app.getHttpServer());

  async function seed() {
    const email = app.get(SimulatedEmailSender);
    const sms = app.get(SimulatedSmsProvider);
    await email.send({ to: 'ana@example.com', subject: 'First', html: '<p>1</p>', text: '1', attachments: [{ filename: 'booking.ics', content: 'BEGIN:VCALENDAR', contentType: 'text/calendar' }] });
    await new Promise((r) => setTimeout(r, 5));
    await email.send({ to: 'bob@example.com', subject: 'Second', html: '<p>2</p>', text: '2' });
    await new Promise((r) => setTimeout(r, 5));
    await sms.send({ to: '+13125550100', body: 'SMS body' });
  }

  it('GET /v1/dev/inbox lists messages newest first with filters', async () => {
    await seed();
    const all = await http().get('/v1/dev/inbox').expect(200);
    expect(all.body.items.map((i: { channel: string }) => i.channel)).toEqual(['sms', 'email', 'email']);
    const first = all.body.items[2];
    expect(first).toMatchObject({ channel: 'email', to: 'ana@example.com', subject: 'First', body: '1', html: '<p>1</p>', status: 'DELIVERED' });
    expect(first.id).toBeTruthy();
    expect(new Date(first.created_at).toISOString()).toBe(first.created_at);
    expect(first.attachments).toEqual([{ filename: 'booking.ics', content_type: 'text/calendar', content: 'BEGIN:VCALENDAR' }]);

    const emails = await http().get('/v1/dev/inbox?channel=email').expect(200);
    expect(emails.body.items.map((i: { subject: string }) => i.subject)).toEqual(['Second', 'First']);
    const ana = await http().get('/v1/dev/inbox?to=ANA@example.com').expect(200);
    expect(ana.body.items).toHaveLength(1);
    // Partial, case-insensitive search for the filter box; `to` stays exact.
    const partial = await http().get('/v1/dev/inbox?q=AN').expect(200);
    expect(partial.body.items.map((i: { to: string }) => i.to)).toContain('ana@example.com');
    expect((await http().get('/v1/dev/inbox?to=ana').expect(200)).body.items).toHaveLength(0);
    const one = await http().get('/v1/dev/inbox?limit=1').expect(200);
    expect(one.body.items).toHaveLength(1);
    const bad = await http().get('/v1/dev/inbox?channel=fax').expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('DELETE /v1/dev/inbox clears simulated messages', async () => {
    await seed();
    const r = await http().delete('/v1/dev/inbox').expect(200);
    expect(r.body).toEqual({ deleted: 3 });
    expect((await http().get('/v1/dev/inbox').expect(200)).body.items).toEqual([]);
  });

  it('GET /v1/dev/status reports modes and which integrations are simulated', async () => {
    const r = await http().get('/v1/dev/status').expect(200);
    expect(r.body).toEqual({
      modes: { auth: 'simulated', payment: 'simulated', email: 'simulated', sms: 'simulated', calendar: 'ics' },
      simulated: ['auth', 'payment', 'email', 'sms', 'calendar'],
    });
  });

  it('inbox hides a channel whose integration is live, and 404s when none is simulated', async () => {
    await seed();
    process.env.EMAIL_MODE = 'smtp';
    resetEnvCache();
    const r = await http().get('/v1/dev/inbox').expect(200);
    expect(r.body.items.map((i: { channel: string }) => i.channel)).toEqual(['sms']);
    expect((await http().get('/v1/dev/inbox?channel=email').expect(404)).body.error.code).toBe('NOT_FOUND');
    process.env.SMS_MODE = 'twilio';
    resetEnvCache();
    await http().get('/v1/dev/inbox').expect(404);
    await http().delete('/v1/dev/inbox').expect(404);
  });

  it('everything is 404 in production', async () => {
    process.env.NODE_ENV = 'production';
    resetEnvCache();
    await http().get('/v1/dev/inbox').expect(404);
    await http().delete('/v1/dev/inbox').expect(404);
    await http().get('/v1/dev/status').expect(404);
  });
});
