import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { Recording } from './recorder';

/** Turns recordings into OpenAPI 3.1 + a Markdown reference. Examples are real captured traffic. */

type Json = Record<string, unknown>;

export function inferSchema(v: unknown, depth = 0): Json {
  if (v === null) return { type: 'null' };
  if (Array.isArray(v)) return { type: 'array', items: v.length && depth < 8 ? inferSchema(v[0], depth + 1) : {} };
  switch (typeof v) {
    case 'string':
      if (/^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/.test(v)) return { type: 'string', format: 'date-time' };
      if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return { type: 'string', format: 'date' };
      return { type: 'string' };
    case 'number':
      return { type: Number.isInteger(v) ? 'integer' : 'number' };
    case 'boolean':
      return { type: 'boolean' };
    case 'object': {
      const o = v as Record<string, unknown>;
      if (depth >= 8) return { type: 'object' };
      return { type: 'object', properties: Object.fromEntries(Object.entries(o).map(([k, x]) => [k, inferSchema(x, depth + 1)])) };
    }
    default:
      return {};
  }
}

function zodSchema(s: z.ZodType | undefined): Json | undefined {
  if (!s) return undefined;
  try {
    const j = z.toJSONSchema(s, { io: 'input', unrepresentable: 'any' }) as Json;
    delete j.$schema;
    return j;
  } catch {
    return undefined;
  }
}

const STATUS_TEXT: Record<number, string> = {
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  204: 'No Content',
  400: 'Validation error',
  401: 'Unauthenticated',
  403: 'Forbidden',
  404: 'Not found',
  409: 'Conflict',
  410: 'Gone (hold expired)',
  413: 'Payload too large',
  422: 'Policy violation',
  423: 'Locked',
  429: 'Rate limited',
};

const opId = (method: string, route: string) =>
  (method.toLowerCase() + route.replace(/\/v1\//, '/').replace(/\{([^}]+)\}/g, 'By_$1').split(/[/-]/).map((p) => (p ? p[0]!.toUpperCase() + p.slice(1) : '')).join('')).replace(/[^A-Za-z0-9_]/g, '');

export function groupByOperation(recs: Recording[]) {
  const ops = new Map<string, Recording[]>();
  for (const r of recs) {
    const k = `${r.meta.method} ${r.meta.route}`;
    ops.set(k, [...(ops.get(k) ?? []), r]);
  }
  return ops;
}

export function buildOpenApi(recs: Recording[], info: { version: string; generatedAt: string }) {
  const paths: Record<string, Record<string, Json>> = {};
  for (const [, list] of groupByOperation(recs)) {
    const meta = list[0]!.meta;
    const params: Json[] = [];
    for (const m of meta.route.matchAll(/\{([^}]+)\}/g)) params.push({ name: m[1], in: 'path', required: true, schema: { type: 'string' } });
    const qs = zodSchema(meta.query) as { properties?: Record<string, Json>; required?: string[] } | undefined;
    if (qs?.properties) {
      for (const [name, schema] of Object.entries(qs.properties)) params.push({ name, in: 'query', required: qs.required?.includes(name) ?? false, schema });
    } else {
      const q = list.find((r) => r.request.query)?.request.query;
      for (const name of Object.keys(q ?? {})) params.push({ name, in: 'query', required: false, schema: { type: 'string' } });
    }
    if (meta.idempotent) params.push({ $ref: '#/components/parameters/IdempotencyKey' });
    if (meta.auth === 'public-key') params.push({ $ref: '#/components/parameters/PublicKey' });

    const responses: Record<string, Json> = {};
    for (const r of list) {
      const code = String(r.response.status);
      const entry = (responses[code] ??= { description: STATUS_TEXT[r.response.status] ?? 'Response' }) as Json;
      if (r.response.status === 204) continue;
      const ct = r.response.contentType.includes('json') ? 'application/json' : r.response.contentType.split(';')[0] || 'text/plain';
      const content = ((entry.content as Json) ??= {}) as Json;
      const media = (content[ct] ??= {
        schema: r.response.status >= 400 && ct === 'application/json' ? { $ref: '#/components/schemas/Error' } : inferSchema(r.response.body),
        examples: {},
      }) as Json;
      (media.examples as Json)[slug(r.example)] = { summary: r.example, value: r.response.body };
    }
    const bodyExamples = list.filter((r) => r.request.body !== undefined);
    const op: Json = {
      tags: [meta.tag],
      summary: meta.summary,
      ...(meta.description ? { description: meta.description } : {}),
      operationId: opId(meta.method, meta.route),
      ...(meta.auth === 'bearer' ? { security: [{ bearerAuth: [] }] } : meta.auth === 'none' || meta.auth === 'public-key' ? { security: [] } : {}),
      ...(meta.roles ? { 'x-roles': meta.roles } : {}),
      ...(meta.devOnly ? { 'x-dev-only': true } : {}),
      parameters: params,
      ...(bodyExamples.length
        ? {
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: zodSchema(meta.body) ?? inferSchema(bodyExamples[0]!.request.body),
                  examples: Object.fromEntries(bodyExamples.map((r) => [slug(r.example), { summary: r.example, value: r.request.body }])),
                },
              },
            },
          }
        : {}),
      responses,
    };
    (paths[meta.route] ??= {})[meta.method.toLowerCase()] = op;
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'Tanco Reserve API',
      version: info.version,
      description:
        'Universal reservations API. Public endpoints (snake_case) power the booking pages and widget; admin endpoints (camelCase) power the staff dashboard. ' +
        `Every example was captured from a real run against seeded demo data on ${info.generatedAt}.`,
    },
    servers: [{ url: 'http://localhost:3001', description: 'Local development' }],
    tags: [...new Set(recs.map((r) => r.meta.tag))].map((name) => ({ name })),
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Staff access token from POST /v1/auth/login (+ MFA). Send X-Restaurant-Id to pick a business.' },
      },
      parameters: {
        IdempotencyKey: { name: 'Idempotency-Key', in: 'header', required: false, schema: { type: 'string', maxLength: 128 }, description: 'Unique per attempt; a retry with the same key and body returns the original response.' },
        PublicKey: { name: 'X-Tanco-Public-Key', in: 'header', required: false, schema: { type: 'string' }, description: 'Public widget key. When sent it must match the business; browser Origin must be allowlisted.' },
      },
      schemas: {
        Error: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['code', 'message', 'request_id'],
              properties: { code: { type: 'string' }, message: { type: 'string' }, details: { type: 'object' }, request_id: { type: 'string' } },
            },
          },
        },
      },
    },
    paths,
  };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'example';

const fence = (lang: string, body: string) => '```' + lang + '\n' + body + '\n```';

function curl(r: Recording) {
  const qs = r.request.query
    ? '?' + Object.entries(r.request.query).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')
    : '';
  const parts = [`curl -X ${r.request.method} 'http://localhost:3001${r.request.url}${qs}'`];
  for (const [k, v] of Object.entries(r.request.headers)) parts.push(`  -H '${k}: ${v}'`);
  if (r.request.body !== undefined) parts.push(`  -H 'Content-Type: application/json' \\\n  -d '${JSON.stringify(r.request.body)}'`);
  return parts.join(' \\\n');
}

export function buildMarkdown(recs: Recording[], generatedAt: string) {
  const ops = groupByOperation(recs);
  const tags = [...new Set(recs.map((r) => r.meta.tag))];
  const lines: string[] = [
    '# Tanco Reserve API reference',
    '',
    `> Generated by \`pnpm --filter @tanco/api docs:generate\` on ${generatedAt}. Every request and response below was **captured from a real run** of the API against the seeded demo data — nothing is hand-written. Machine-readable spec: [\`openapi.json\`](./openapi.json) (also served at \`/openapi.json\`, interactive at \`/docs\`).`,
    '',
    '## Conventions',
    '',
    '| Topic | Rule |',
    '|---|---|',
    '| Base URL | `http://localhost:3001` (local) |',
    '| Public API | `/v1/public/*`, snake_case, no login. Optional `X-Tanco-Public-Key`; a browser `Origin` must be allowlisted by the business. |',
    '| Admin API | `/v1/admin/*`, camelCase, `Authorization: Bearer <token>`; `X-Restaurant-Id` selects the business for multi-business users. |',
    '| Errors | `{ "error": { "code", "message", "details", "request_id" } }` with stable codes (see below). |',
    '| Idempotency | `Idempotency-Key` on holds, bookings and payments: same key + body → same response; different body → 422 `IDEMPOTENCY_CONFLICT`. |',
    '| Time | Instants are ISO 8601 UTC; local dates `YYYY-MM-DD` and wall times `HH:mm` are in the business IANA time zone (`time_zone`). |',
    '| Money | Integer minor units + ISO 4217 currency (`2500` + `USD` = $25.00). |',
    '',
    '| Error code | HTTP | Meaning |',
    '|---|---|---|',
    '| VALIDATION_ERROR | 400 | Input failed validation; `details.issues[]` lists `path` + `message`. |',
    '| UNAUTHENTICATED | 401 | Missing/invalid/expired token. |',
    '| FORBIDDEN / ORIGIN_NOT_ALLOWED / PASSWORD_CHANGE_REQUIRED / RESTAURANT_NOT_LIVE | 403 | Not allowed (role, embed origin, forced password change, business not live). |',
    '| NOT_FOUND | 404 | Unknown or other-tenant id/token (never 403, to avoid leaking existence). |',
    '| SLOT_UNAVAILABLE / INVALID_TRANSITION | 409 | Inventory taken (with `alternatives`) or illegal status change. |',
    '| HOLD_EXPIRED | 410 | The temporary hold ran out; start again. |',
    '| POLICY_VIOLATION / IDEMPOTENCY_CONFLICT | 422 | Business rule (cutoff, party size, nights…) or reused key. |',
    '| ACCOUNT_LOCKED | 423 | Too many failed sign-ins. |',
    '| RATE_LIMITED | 429 | Slow down. |',
    '',
    '## Contents',
    '',
    ...tags.map((t) => `- [${t}](#${t.toLowerCase().replace(/[^a-z0-9]+/g, '-')})`),
    '',
  ];
  for (const tag of tags) {
    lines.push(`## ${tag}`, '');
    lines.push('| Method | Path | Summary | Auth |', '|---|---|---|---|');
    for (const [, list] of ops) {
      const m = list[0]!.meta;
      if (m.tag !== tag) continue;
      lines.push(`| \`${m.method}\` | \`${m.route}\` | ${m.summary} | ${authLabel(m)} |`);
    }
    lines.push('');
    for (const [, list] of ops) {
      const m = list[0]!.meta;
      if (m.tag !== tag) continue;
      lines.push(`### ${m.method} ${m.route}`, '', `**${m.summary}.** ${m.description ?? ''}`.trim(), '');
      lines.push(`- Auth: ${authLabel(m)}${m.roles ? ` (roles: ${m.roles.join(', ')})` : ''}${m.idempotent ? ' · supports `Idempotency-Key`' : ''}${m.devOnly ? ' · **development/test only**' : ''}`);
      const qs = zodSchema(m.query) as { properties?: Record<string, Json>; required?: string[] } | undefined;
      if (qs?.properties) {
        lines.push('', '| Query parameter | Type | Required | Notes |', '|---|---|---|---|');
        for (const [k, s] of Object.entries(qs.properties)) lines.push(`| \`${k}\` | ${typeOf(s)} | ${qs.required?.includes(k) ? 'yes' : 'no'} | ${notes(s)} |`);
      }
      const bs = zodSchema(m.body) as { properties?: Record<string, Json>; required?: string[] } | undefined;
      if (bs?.properties) {
        lines.push('', '| Body field | Type | Required | Notes |', '|---|---|---|---|');
        for (const [k, s] of Object.entries(bs.properties)) lines.push(`| \`${k}\` | ${typeOf(s)} | ${bs.required?.includes(k) ? 'yes' : 'no'} | ${notes(s)} |`);
      }
      for (const r of list) {
        lines.push('', `#### Example — ${r.example} (\`${r.response.status}\`)`, '', fence('bash', curl(r)));
        if (r.response.status !== 204) {
          const body = typeof r.response.body === 'string' ? r.response.body : JSON.stringify(r.response.body, null, 2);
          lines.push('', `Response \`${r.response.status}\`:`, '', fence(typeof r.response.body === 'string' ? 'text' : 'json', truncate(body)));
        }
      }
      lines.push('');
    }
  }
  return lines.join('\n');
}

function truncate(s: string) {
  const ls = s.split('\n');
  return ls.length > 120 ? [...ls.slice(0, 120), `… (${ls.length - 120} more lines, see openapi.json)`].join('\n') : s;
}

function authLabel(m: Recording['meta']) {
  return { none: 'none', bearer: 'Bearer token', 'public-key': 'public (optional public key)', signature: 'provider signature' }[m.auth ?? 'bearer'];
}

function typeOf(s: Json): string {
  if (s.enum) return (s.enum as unknown[]).map((x) => `\`${String(x)}\``).join(' \\| ');
  if (s.anyOf) return (s.anyOf as Json[]).map(typeOf).join(' or ');
  if (s.type === 'array') return `array of ${typeOf((s.items as Json) ?? {})}`;
  return String(s.type ?? (s.format ? 'string' : 'any')) + (s.format ? ` (${String(s.format)})` : '');
}

function notes(s: Json) {
  const n: string[] = [];
  if (s.minimum !== undefined) n.push(`min ${String(s.minimum)}`);
  if (s.maximum !== undefined) n.push(`max ${String(s.maximum)}`);
  if (s.minLength !== undefined) n.push(`min length ${String(s.minLength)}`);
  if (s.maxLength !== undefined) n.push(`max length ${String(s.maxLength)}`);
  if (s.format === 'date-time') n.push('ISO 8601 with offset, e.g. `2027-01-12T15:00:00Z`');
  else if (s.format === 'email') n.push('email address');
  else if (s.pattern && String(s.pattern).length <= 48) n.push(`pattern \`${String(s.pattern)}\``);
  if (s.default !== undefined) n.push(`default \`${JSON.stringify(s.default)}\``);
  return n.join(', ').replace(/\|/g, '\\|');
}

/** Writes the OpenAPI spec (committed, served at /docs) and the Markdown reference (local docs folder, not committed). */
export function writeDocs(specPath: string, markdownPath: string, recs: Recording[], version: string) {
  const generatedAt = new Date().toISOString().slice(0, 10);
  const spec = buildOpenApi(recs, { version, generatedAt });
  writeFileSync(specPath, JSON.stringify(spec, null, 2) + '\n');
  mkdirSync(dirname(markdownPath), { recursive: true });
  writeFileSync(markdownPath, buildMarkdown(recs, generatedAt) + '\n');
  return spec;
}
