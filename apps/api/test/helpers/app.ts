import './env';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../../src/bootstrap';

export async function bootApp(): Promise<INestApplication> {
  const app = await createApp();
  await app.init();
  return app;
}
