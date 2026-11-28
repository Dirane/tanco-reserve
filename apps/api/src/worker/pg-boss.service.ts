import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import PgBoss from 'pg-boss';
import { env } from '../config/env';
import { QUEUES, RETRY, type JobQueue, type QueueName, type SendJobOptions } from './jobs';

/**
 * pg-boss on the owner connection (DATABASE_URL): it creates and migrates its own schema "pgboss".
 * Nothing connects until start() is called by the WorkerRunner.
 */
@Injectable()
export class PgBossService implements JobQueue, OnApplicationShutdown {
  readonly boss: PgBoss;
  private started = false;
  private readonly log = new Logger('PgBoss');

  constructor() {
    this.boss = new PgBoss({ connectionString: env().DATABASE_URL, schema: 'pgboss', application_name: 'tanco-worker', max: 5 });
    this.boss.on('error', (e) => this.log.error(e));
  }

  async start() {
    if (this.started) return;
    await this.boss.start();
    this.started = true;
    for (const name of Object.values(QUEUES)) {
      const existing = await this.boss.getQueue(name);
      if (!existing) await this.boss.createQueue(name, { name, ...RETRY, expireInMinutes: 5 });
    }
  }

  async send(name: QueueName, data: object, opts: SendJobOptions = {}) {
    return this.boss.send(name, data, { ...RETRY, ...(opts.id ? { id: opts.id } : {}), ...(opts.startAfter ? { startAfter: opts.startAfter } : {}) });
  }

  async stop() {
    if (!this.started) return;
    this.started = false;
    await this.boss.stop({ graceful: true, timeout: 10_000 });
  }

  async onApplicationShutdown() {
    await this.stop();
  }
}
