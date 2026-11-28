import { Logger } from '@nestjs/common';
import { createApp } from './bootstrap';
import { env } from './config/env';

async function main() {
  const app = await createApp();
  await app.listen(env().PORT);
  Logger.log(`API listening on http://localhost:${env().PORT}`, 'Bootstrap');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
