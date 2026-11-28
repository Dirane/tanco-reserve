import { icsUidFor } from '../src/public/ics';
import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurant } from './helpers/fixtures';
import { OutboxRelayService } from '../src/worker/outbox-relay.service';
import { QUEUES } from '../src/worker/jobs';
import { asTenant, createReservation, emitEvent, sysDb, workerTestModule } from './worker-helpers';

describe('worker: outbox -> notifications', () => {
  let w: Awaited<ReturnType<typeof workerTestModule>>;
  let relay: OutboxRelayService;

  beforeAll(async () => {
    w = await workerTestModule();
    relay = w.mod.get(OutboxRelayService);
  });
  afterAll(async () => {
    await w.mod.close();
    await ownerDb.$disconnect();
    await sysDb.$disconnect();
  });
  beforeEach(async () => {
    await resetDb();
    w.queue.jobs = [];
    w.flaky.failWith = null;
  });

  const inbox = (channel?: string) =>
    ownerDb.simMessage.findMany({ where: channel ? { channel } : {}, orderBy: { createdAt: 'asc' } });

  it('confirmed event -> exactly one confirmation email with manage link and .ics', async () => {
    const { restaurant } = await createRestaurant();
    const { reservation, guest } = await createReservation(restaurant.id);
    await emitEvent(restaurant.id, 'reservation.confirmed.v1', { reservationId: reservation.id, version: reservation.version });

    expect(await relay.relayOnce()).toBe(1);
    await w.runQueued();

    const emails = await inbox('email');
    expect(emails).toHaveLength(1);
    const m = emails[0]!;
    expect(m.to).toBe(guest!.email);
    expect(m.subject).toContain('Booking confirmed');
    expect(m.subject).toContain(restaurant.name);
    const manage = `http://localhost:3000/manage/${reservation.manageToken}`;
    expect(m.body).toContain(manage);
    expect(m.html).toContain(manage);
    expect(m.html).toContain('lang="en"');
    const meta = m.meta as { attachments: string[]; attachmentFiles: { content: string }[] };
    expect(meta.attachments).toEqual(['booking.ics']);
    expect(meta.attachmentFiles[0]!.content).toMatch(/^BEGIN:VCALENDAR\r\n/);
    expect(meta.attachmentFiles[0]!.content).toContain(`UID:${icsUidFor(reservation.id)}`);

    const n = await sysDb.notification.findMany({ where: { reservationId: reservation.id } });
    expect(n.find((x) => x.type === 'confirmed' && x.channel === 'email')?.status).toBe('SENT');
    // No SMS consent -> SMS skipped, not sent.
    expect(n.find((x) => x.type === 'confirmed' && x.channel === 'sms')?.status).toBe('SKIPPED');
    expect(await inbox('sms')).toHaveLength(0);
    // The event is marked processed.
    expect((await sysDb.outboxEvent.findFirstOrThrow()).processedAt).not.toBeNull();
  });

  it('processing the same event twice sends one email', async () => {
    const { restaurant } = await createRestaurant();
    const { reservation } = await createReservation(restaurant.id);
    const ev = await emitEvent(restaurant.id, 'reservation.confirmed.v1', { reservationId: reservation.id, version: reservation.version });
    const job = { id: ev.id, restaurantId: ev.restaurantId, type: ev.type, payload: ev.payload as Record<string, unknown> };

    await w.events.handle(job);
    await w.runQueued();
    // Redelivery after a crash: the handler runs again and all its jobs are re-sent.
    const planned = await w.events.plan(job);
    for (const p of planned.filter((j) => j.name === QUEUES.SEND_NOTIFICATION)) await w.notifications.send(p.data as never);
    await w.events.handle(job);
    await w.runQueued();

    expect(await inbox('email')).toHaveLength(1);
  });

  it('SMS is sent for confirmed when the guest has a phone and SMS consent', async () => {
    const { restaurant } = await createRestaurant();
    const { reservation } = await createReservation(restaurant.id, { guest: { smsConsent: true } });
    await emitEvent(restaurant.id, 'reservation.confirmed.v1', { reservationId: reservation.id, version: reservation.version });
    await relay.relayOnce();
    await w.runQueued();
    const sms = await inbox('sms');
    expect(sms).toHaveLength(1);
    expect(sms[0]!.to).toBe('+13125550100');
    expect(sms[0]!.body).toContain(reservation.manageToken);
    expect(sms[0]!.body).toContain('STOP');
  });

  it('email provider failure -> notification FAILED with lastError, booking unaffected, succeeds after recovery', async () => {
    const { restaurant } = await createRestaurant();
    const { reservation } = await createReservation(restaurant.id);
    const job = { restaurantId: restaurant.id, reservationId: reservation.id, type: 'confirmed' as const, channel: 'email' as const, version: reservation.version };

    w.flaky.failWith = 'SMTP 421 try again later';
    await expect(w.notifications.send(job)).rejects.toThrow('421');
    await expect(w.notifications.send(job)).rejects.toThrow('421');
    let n = await sysDb.notification.findFirstOrThrow({ where: { reservationId: reservation.id } });
    expect(n.status).toBe('FAILED');
    expect(n.attempts).toBe(2);
    expect(n.lastError).toContain('421');
    const r = await asTenant(restaurant.id, (tx) => tx.reservation.findUniqueOrThrow({ where: { id: reservation.id } }));
    expect(r.status).toBe('CONFIRMED');
    expect(r.version).toBe(reservation.version);
    expect(await inbox('email')).toHaveLength(0);

    w.flaky.failWith = null;
    expect(await w.notifications.send(job)).toBe('SENT');
    expect(await w.notifications.send(job)).toBe('ALREADY_SENT');
    n = await sysDb.notification.findFirstOrThrow({ where: { reservationId: reservation.id } });
    expect(n).toMatchObject({ status: 'SENT', attempts: 3, lastError: null });
    expect(n.providerMessageId).toMatch(/^sim_/);
    expect(await inbox('email')).toHaveLength(1);
  });

  it('concurrent sends of the same notification deliver once', async () => {
    const { restaurant } = await createRestaurant();
    const { reservation } = await createReservation(restaurant.id);
    const job = { restaurantId: restaurant.id, reservationId: reservation.id, type: 'confirmed' as const, channel: 'email' as const, version: reservation.version };
    const out = await Promise.all([w.notifications.send(job), w.notifications.send(job), w.notifications.send(job)]);
    expect(out.filter((o) => o === 'SENT')).toHaveLength(1);
    expect(await inbox('email')).toHaveLength(1);
  });

  it('confirmation schedules a reminder 24 h before the start', async () => {
    const { restaurant } = await createRestaurant();
    const { reservation } = await createReservation(restaurant.id);
    await emitEvent(restaurant.id, 'reservation.confirmed.v1', { reservationId: reservation.id, version: reservation.version });
    await relay.relayOnce();
    await w.runQueued();
    const reminders = w.queue.jobs.filter((j) => j.name === QUEUES.SEND_REMINDER);
    expect(reminders.map((j) => j.data.channel).sort()).toEqual(['email', 'sms']);
    expect(reminders[0]!.opts.startAfter!.getTime()).toBe(reservation.startAt.getTime() - 24 * 3600_000);

    await w.runQueued({ reminders: true });
    const emails = await inbox('email');
    expect(emails.map((e) => e.subject)).toEqual([expect.stringContaining('Booking confirmed'), expect.stringContaining('Reminder')]);
  });

  it('no reminder for a booking less than 24 h away', async () => {
    const { restaurant } = await createRestaurant();
    const { reservation } = await createReservation(restaurant.id, { startAt: new Date(Date.now() + 5 * 3600_000) });
    await emitEvent(restaurant.id, 'reservation.confirmed.v1', { reservationId: reservation.id, version: reservation.version });
    await relay.relayOnce();
    await w.runQueued();
    expect(w.queue.jobs.filter((j) => j.name === QUEUES.SEND_REMINDER)).toHaveLength(0);
  });

  it('cancelled before the reminder -> no reminder; cancellation goes to diner and restaurant', async () => {
    const { restaurant } = await createRestaurant();
    const { reservation, guest } = await createReservation(restaurant.id);
    await emitEvent(restaurant.id, 'reservation.confirmed.v1', { reservationId: reservation.id, version: reservation.version });
    await relay.relayOnce();
    await w.runQueued();
    await asTenant(restaurant.id, (tx) =>
      tx.reservation.update({ where: { id: reservation.id }, data: { status: 'CANCELLED', version: { increment: 1 }, cancelReason: 'Change of plans', cancelledAt: new Date() } }),
    );
    await emitEvent(restaurant.id, 'reservation.cancelled.v1', { reservationId: reservation.id, version: reservation.version + 1 });
    await relay.relayOnce();
    await w.runQueued({ reminders: true });

    const emails = await inbox('email');
    expect(emails.map((e) => e.subject)).not.toContainEqual(expect.stringContaining('Reminder'));
    const cancelled = emails.filter((e) => /cancel/i.test(e.subject ?? ''));
    expect(cancelled.map((e) => e.to).sort()).toEqual([guest!.email, restaurant.email].sort());
    expect(cancelled.find((e) => e.to === restaurant.email)!.body).toContain('Change of plans');
    const rem = await sysDb.notification.findFirstOrThrow({ where: { reservationId: reservation.id, type: 'reminder_24h', channel: 'email' } });
    expect(rem.status).toBe('SKIPPED');
  });

  it('version changed (rescheduled) -> old reminder skipped, rescheduled email with .ics sent', async () => {
    const { restaurant } = await createRestaurant();
    const { reservation } = await createReservation(restaurant.id);
    await emitEvent(restaurant.id, 'reservation.confirmed.v1', { reservationId: reservation.id, version: reservation.version });
    await relay.relayOnce();
    await w.runQueued();
    const oldReminder = w.queue.take([QUEUES.SEND_REMINDER]).find((j) => j.data.channel === 'email')!;

    const newStart = new Date(reservation.startAt.getTime() + 24 * 3600_000);
    await asTenant(restaurant.id, (tx) =>
      tx.reservation.update({ where: { id: reservation.id }, data: { startAt: newStart, endAt: new Date(newStart.getTime() + 5400_000), version: { increment: 1 } } }),
    );
    expect(await w.notifications.send(oldReminder.data)).toBe('SKIPPED');
    const n = await sysDb.notification.findFirstOrThrow({ where: { reservationId: reservation.id, type: 'reminder_24h', channel: 'email', version: reservation.version } });
    expect(n.lastError).toContain('version');

    await emitEvent(restaurant.id, 'reservation.rescheduled.v1', { reservationId: reservation.id, version: reservation.version + 1 });
    await relay.relayOnce();
    await w.runQueued();
    const resched = (await inbox('email')).find((e) => e.subject?.includes('Booking changed'))!;
    expect((resched.meta as { attachments: string[] }).attachments).toEqual(['booking.ics']);
    const newReminder = w.queue.jobs.find((j) => j.name === QUEUES.SEND_REMINDER && j.data.channel === 'email')!;
    expect(newReminder.data.version).toBe(reservation.version + 1);
    expect(await w.notifications.send(newReminder.data)).toBe('SENT');
  });

  it('pending payment email links to the deposit checkout; receipt and refund emails show amounts', async () => {
    const { restaurant } = await createRestaurant();
    const { reservation } = await createReservation(restaurant.id, { status: 'PENDING_PAYMENT', holdExpiresAt: new Date(Date.now() + 15 * 60_000) });
    const payment = await asTenant(restaurant.id, (tx) =>
      tx.payment.create({ data: { restaurantId: restaurant.id, reservationId: reservation.id, provider: 'simulated', sessionId: 'cs_sim_test123', amountMinor: 6000, currency: 'USD' } }),
    );
    await emitEvent(restaurant.id, 'reservation.pending_payment.v1', { reservationId: reservation.id, version: reservation.version });
    await relay.relayOnce();
    await w.runQueued();
    let emails = await inbox('email');
    expect(emails).toHaveLength(1);
    expect(emails[0]!.html).toContain('http://localhost:3000/sim/checkout/cs_sim_test123');
    expect(emails[0]!.body).toContain('$60.00');

    await asTenant(restaurant.id, async (tx) => {
      await tx.reservation.update({ where: { id: reservation.id }, data: { status: 'CONFIRMED', version: { increment: 1 }, holdToken: null } });
      await tx.payment.update({ where: { id: payment.id }, data: { status: 'SUCCEEDED' } });
    });
    await emitEvent(restaurant.id, 'payment.succeeded.v1', { reservationId: reservation.id, paymentId: payment.id, amountMinor: 6000, version: reservation.version + 1 });
    await emitEvent(restaurant.id, 'payment.refunded.v1', { reservationId: reservation.id, paymentId: payment.id, amountMinor: 2500, version: reservation.version + 1 });
    await relay.relayOnce();
    await w.runQueued();
    emails = await inbox('email');
    expect(emails.find((e) => e.subject?.startsWith('Receipt'))!.body).toContain('$60.00');
    expect(emails.find((e) => e.subject?.startsWith('Refund'))!.body).toContain('$25.00');
  });

  it('guest without email -> email notification skipped, nothing sent', async () => {
    const { restaurant } = await createRestaurant();
    const { reservation } = await createReservation(restaurant.id, { guest: { email: null } });
    await emitEvent(restaurant.id, 'reservation.confirmed.v1', { reservationId: reservation.id, version: reservation.version });
    await relay.relayOnce();
    await w.runQueued();
    expect(await inbox()).toHaveLength(0);
    const n = await sysDb.notification.findFirstOrThrow({ where: { reservationId: reservation.id, type: 'confirmed', channel: 'email' } });
    expect(n).toMatchObject({ status: 'SKIPPED', lastError: 'no email address' });
  });
});
