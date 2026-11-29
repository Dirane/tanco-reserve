import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { env } from './config/env';
import { requestId } from './common/request-id.middleware';
import { firstPartyOrigins } from './common/origin-policy';
import { PrismaService } from './db/prisma.service';
import { EmbedOriginCache, setEmbedOriginCache } from './platform/origin-cache';

/** JSON / form bodies above this are refused with 413 (bookings and admin payloads are a few KB). */
export const BODY_LIMIT = '100kb';

const CORS_HEADERS = ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Tanco-Public-Key', 'X-Restaurant-Id', 'X-Request-Id'];

/**
 * Dynamic CORS (spec §10, §13 "Public widget -> API: CORS/origin validation"):
 *  - first-party origins (WEB_ORIGIN, PUBLIC_BOOKING_URL): every route, credentials allowed;
 *  - an origin in some tenant's allowedOrigins: /v1/public/* only, no credentials;
 *  - anything else: no CORS headers (the browser blocks the response).
 * The per-tenant 403 ORIGIN_NOT_ALLOWED check runs inside the public endpoints (common/origin-policy.ts).
 */
export function corsDelegate(cache: EmbedOriginCache) {
  const firstParty = new Set(firstPartyOrigins());
  return (req: Request, cb: (err: Error | null, options: CorsOptions) => void) => {
    const base: CorsOptions = { allowedHeaders: CORS_HEADERS, exposedHeaders: ['X-Request-Id'], maxAge: 600 };
    const origin = req.header('origin');
    if (!origin) return cb(null, { ...base, origin: false });
    if (firstParty.has(origin)) return cb(null, { ...base, origin: true, credentials: true });
    const path = (req.originalUrl ?? req.url ?? '').split('?')[0]!;
    if (!path.startsWith('/v1/public/') || origin === 'null') return cb(null, { ...base, origin: false });
    cache
      .has(origin)
      .then((ok) => cb(null, { ...base, origin: ok, credentials: false }))
      .catch(() => cb(null, { ...base, origin: false }));
  };
}

/** Body-parser failures (malformed JSON, 413) get the standard error envelope, never a stack trace. */
function bodyErrorHandler(err: Error & { status?: number; type?: string }, req: Request & { id?: string }, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);
  const status = err.status ?? (err.type ? 400 : 500);
  if (status === 413) return res.status(413).json({ error: { code: 'VALIDATION_ERROR', message: 'Request body is too large', details: { limit: BODY_LIMIT }, request_id: req.id } });
  if (status >= 400 && status < 500)
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Request body is not valid JSON', request_id: req.id } });
  return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong', request_id: req.id } });
}

/** Builds the HTTP app. Shared by main.ts and the e2e tests so both run the same stack. */
export async function createApp(): Promise<INestApplication> {
  const e = env();
  const prod = e.NODE_ENV === 'production';
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true, // webhooks verify signatures over the exact bytes
    bodyParser: false, // registered below with explicit limits
    logger: e.NODE_ENV === 'test' ? ['error'] : ['log', 'warn', 'error'],
  });
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(requestId);
  // JSON API: nothing may render, frame or be sniffed. HSTS only where TLS terminates for us (production).
  app.use(
    helmet({
      contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] } },
      frameguard: { action: 'deny' },
      noSniff: true,
      referrerPolicy: { policy: 'no-referrer' },
      hsts: prod ? { maxAge: 31_536_000, includeSubDomains: true } : false,
      crossOriginResourcePolicy: { policy: 'cross-origin' }, // CORS decides who may read; CORP would block the embed widget
      xPoweredBy: false,
    }),
  );
  const cache = new EmbedOriginCache(() => app.get(PrismaService).system);
  setEmbedOriginCache(cache);
  app.enableCors(corsDelegate(cache));
  app.use(cookieParser());
  app.useBodyParser('json', { limit: BODY_LIMIT });
  app.useBodyParser('urlencoded', { limit: BODY_LIMIT, extended: false });
  app.use(bodyErrorHandler);
  app.enableShutdownHooks();
  return app;
}
