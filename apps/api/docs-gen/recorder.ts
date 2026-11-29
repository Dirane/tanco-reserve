import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';
import { z } from 'zod';

/**
 * Records real request/response pairs while a documentation scenario drives the in-process API.
 * Every example in docs/openapi.json and docs/api-reference.md comes from one of these recordings.
 */

export type Auth = 'none' | 'bearer' | 'public-key' | 'signature';

export interface OpMeta {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** OpenAPI path template, e.g. /v1/public/bookings/{token} */
  route: string;
  tag: string;
  summary: string;
  description?: string;
  auth: Auth;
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

const SHOW_HEADERS = ['idempotency-key', 'x-tanco-public-key', 'x-restaurant-id', 'origin', 'x-sim-signature', 'stripe-signature'];

export function redact(v: unknown): unknown {
  if (typeof v === 'string') {
    if (/^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(v)) return `${v.slice(0, 24)}…(JWT, truncated)`;
    if (/^Bearer eyJ/.test(v)) return 'Bearer eyJhbGciOiJIUzI1NiJ9…(truncated)';
    return v;
  }
  if (Array.isArray(v)) return v.slice(0, 5).map(redact).concat(v.length > 5 ? [`… ${v.length - 5} more`] : []);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redact(x)]));
  return v;
}

export class DocRecorder {
  readonly recordings: Recording[] = [];
  constructor(private readonly app: INestApplication) {}

  async call(meta: OpMeta, input: CallInput, expectStatus: number): Promise<Response> {
    const server = this.app.getHttpServer();
    const m = meta.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
    let req = request(server)[m](input.url);
    const headers: Record<string, string> = { ...(input.headers ?? {}) };
    if (input.token) headers.Authorization = `Bearer ${input.token}`;
    for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
    if (input.query) req = req.query(Object.fromEntries(Object.entries(input.query).filter(([, v]) => v !== undefined)) as Record<string, string>);
    if (input.body !== undefined) req = input.raw ? req.set('Content-Type', 'application/json').send(input.body as string) : req.send(input.body as object);
    const res = await req;
    if (res.status !== expectStatus) {
      throw new Error(`${meta.method} ${input.url} expected ${expectStatus}, got ${res.status}: ${JSON.stringify(res.body).slice(0, 800)}`);
    }
    const contentType = String(res.headers['content-type'] ?? '');
    const body = contentType.includes('json') ? res.body : res.text?.slice(0, 1200);
    this.recordings.push({
      meta,
      example: input.example ?? (res.status < 300 ? 'Success' : `Error ${res.status}`),
      request: {
        method: meta.method,
        url: input.url,
        query: input.query,
        headers: Object.fromEntries(
          Object.entries(headers)
            .filter(([k]) => SHOW_HEADERS.includes(k.toLowerCase()) || k === 'Authorization')
            .map(([k, v]) => [k, String(redact(v))]),
        ),
        body: input.raw && typeof input.body === 'string' ? safeJson(input.body) : input.body,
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
