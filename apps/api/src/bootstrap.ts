import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { env } from './config/env';
import { requestId } from './common/request-id.middleware';

/** Builds the HTTP app. Shared by main.ts and the e2e tests so both run the same stack. */
export async function createApp(): Promise<INestApplication> {
  const e = env();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true, // webhooks verify signatures over the exact bytes
    logger: e.NODE_ENV === 'test' ? ['error'] : ['log', 'warn', 'error'],
  });
  app.set('trust proxy', 1);
  app.use(requestId);
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    // Public endpoints are called from the booking page origin; admin uses the same origin.
    origin: (origin, cb) => cb(null, !origin || origin === e.WEB_ORIGIN || origin === e.PUBLIC_BOOKING_URL),
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Tanco-Public-Key', 'X-Restaurant-Id', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id'],
  });
  app.enableShutdownHooks();
  return app;
}
