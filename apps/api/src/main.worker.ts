import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { env } from './config/env';
import { WorkerModule } from './worker/worker.module';
import { WorkerRunner } from './worker/worker.runner';

/** Background worker: Nest application context without HTTP. Run with `pnpm --filter @tanco/api dev:worker`. */
async function main() {
  const e = env();
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    logger: e.NODE_ENV === 'test' ? ['error'] : ['log', 'warn', 'error'],
  });
  app.enableShutdownHooks();
  await app.get(WorkerRunner).start();
  Logger.log(
    `modes: payment=${e.PAYMENT_MODE} email=${e.EMAIL_MODE} sms=${e.SMS_MODE} calendar=${e.CALENDAR_MODE}`,
    'Worker',
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
