import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';
import { z } from 'zod';

/**
 * Records real request/response pairs while a documentation scenario drives the in-process API.
 * Every example in apps/api/openapi.json comes from one of these recordings.
 */

export type Auth = 'none' | 'bearer' | 'public-key' | 'signature';

export interface OpMeta {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** OpenAPI path template, e.g. /v1/public/bookings/{token} */
  route: string;
  tag: string;
  summary: string;
  description?: string;
  /** Default: bearer (staff token). */
  auth?: Auth;
  roles?: string[];
  query?: z.ZodType;
  body?: z.ZodType;
  idempotent?: boolean;
  devOnly?: boolean;
}

export interface CallInput {
  url: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
  token?: string;
  /** Short label for this example, e.g. "Slot just taken". */
  example?: string;
  raw?: boolean;
}

export interface Recording {
  meta: OpMeta;
  example: string;
  request: { method: string; url: string; query?: Record<string, unknown>; headers: Record<string, string>; body?: unknown };
  response: { status: number; contentType: string; body: unknown };
}

const SHOW_HEADERS = ['idempotency-key', 'x-tanco-public-key', 'x-tenant-id', 'origin', 'tanco-signature', 'stripe-signature', 'x-tanco-signature', 'x-tanco-timestamp', 'x-tanco-event-id'];

/** Fields whose values are credentials or one-time tokens (shortened in the published examples). */
const SECRET_KEY = /(token|secret|password|signature|^publicKey$|^public_key$|^code$|^challengeId$|^sessionId$|^session_id$)/i;
const shorten = (v: string) => (v.length > 12 ? `${v.slice(0, 6)}…(redacted)` : v);
/** Long random path segments are tokens (manage links, holds, offers, checkout sessions). */
const shortenPathTokens = (v: string) => v.replace(/\/([\w-]{24,})(?=[/?#\s\\]|$)/g, (_, seg: string) => `/${shorten(seg)}`);

/**
 * Example values for the published reference: JWTs and every token/secret/key field are shortened, so the
 * document never carries anything that looks like a usable credential (they come from a throwaway docs
 * database anyway) and does not change on every run more than it has to.
 */
export function redact(v: unknown, key = ''): unknown {
  if (typeof v === 'string') {
    if (/^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(v)) return `${v.slice(0, 24)}…(JWT, truncated)`;
    if (/^Bearer eyJ/.test(v)) return 'Bearer eyJhbGciOiJIUzI1NiJ9…(truncated)';
    if (SECRET_KEY.test(key) && !/^\d{6}$/.test(v)) return shorten(v);
    return shortenPathTokens(v);
  }
  if (Array.isArray(v)) return v.slice(0, 5).map((x) => redact(x, key)).concat(v.length > 5 ? [`… ${v.length - 5} more`] : []);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redact(x, k)]));
  return v;
}

export class DocRecorder {
  readonly recordings: Recording[] = [];
  readonly warnings: string[] = [];
  constructor(readonly app: INestApplication) {}

  /** expectStatus null = record whatever comes back (outcome depends on configuration), but never a 5xx. */
  async call(inMeta: OpMeta, input: CallInput, expectStatus: number | null): Promise<Response> {
    const meta: OpMeta = { ...inMeta, auth: inMeta.auth ?? 'bearer' };
    const server = this.app.getHttpServer();
    const m = meta.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
    let req = request(server)[m](input.url);
    const headers: Record<string, string> = { ...(input.headers ?? {}) };
    if (input.token) headers.Authorization = `Bearer ${input.token}`;
    for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
    if (input.query) req = req.query(Object.fromEntries(Object.entries(input.query).filter(([, v]) => v !== undefined)) as Record<string, string>);
    if (input.body !== undefined) req = input.raw ? req.set('Content-Type', 'application/json').send(input.body as string) : req.send(input.body as object);
    const res = await req;
    const sameSuccessClass = expectStatus !== null && expectStatus < 300 && res.status >= 200 && res.status < 300;
    if (sameSuccessClass && res.status !== expectStatus) this.warnings.push(`${meta.method} ${meta.route}: expected ${expectStatus}, recorded ${res.status}`);
    if (expectStatus === null ? res.status >= 500 : res.status !== expectStatus && !sameSuccessClass) {
      throw new Error(`${meta.method} ${input.url} expected ${expectStatus}, got ${res.status}: ${JSON.stringify(res.body).slice(0, 800)}`);
    }
    const contentType = String(res.headers['content-type'] ?? '');
    const body =
      meta.route === '/openapi.json'
        ? { openapi: '3.1.0', info: { title: 'Tanco Reserve API' }, paths: '… (this document)' }
        : contentType.includes('json')
          ? redact(res.body)
          : shortenPathTokens(res.text?.slice(0, 1200) ?? '');
    this.recordings.push({
      meta,
      example: input.example ?? (res.status < 300 ? 'Success' : `Error ${res.status}`),
      request: {
        method: meta.method,
        url: shortenPathTokens(input.url),
        query: input.query,
        headers: Object.fromEntries(
          Object.entries(headers)
            .filter(([k]) => SHOW_HEADERS.includes(k.toLowerCase()) || k === 'Authorization')
            .map(([k, v]) => [k, String(redact(v, k))]),
        ),
        body: redact(input.raw && typeof input.body === 'string' ? safeJson(input.body) : input.body),
      },
      response: { status: res.status, contentType, body },
    });
    return res;
  }
}

function safeJson(s: string) {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}
