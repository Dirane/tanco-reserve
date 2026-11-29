import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { env } from '../config/env';

/**
 * Outbound webhook security (docs/universal-design.md §8, docs/modules/12-platform-and-security.md):
 *  - HMAC-SHA256 signatures over "<timestamp>.<body>" (X-Tanco-Signature: v1=<hex>)
 *  - SSRF guard: http(s) only (https only in production), every resolved A/AAAA address must be public
 *    unless WEBHOOK_ALLOW_PRIVATE=true; the vetted address is the one connected to (no DNS rebinding window);
 *    no redirects are followed; 10 s timeout; response body read capped.
 */

export const SIGNATURE_HEADER = 'X-Tanco-Signature';
export const TIMESTAMP_HEADER = 'X-Tanco-Timestamp';
export const EVENT_ID_HEADER = 'X-Tanco-Event-ID';
export const DEFAULT_TOLERANCE_SECONDS = 300;

/** New endpoint secret: whsec_ + 32 random bytes (hex). The HMAC key is the whole string, UTF-8. */
export const newWebhookSecret = () => `whsec_${randomBytes(32).toString('hex')}`;

export function computeSignature(secret: string, timestamp: number | string, body: string | Buffer): string {
  return createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex');
}

export const signatureHeaderValue = (secret: string, timestamp: number | string, body: string | Buffer) => `v1=${computeSignature(secret, timestamp, body)}`;

/**
 * Receiver-side verification (also used by our tests and documented for customers).
 * Accepts a header with one or more "v1=<hex>" entries (comma or space separated, e.g. during secret rotation).
 * Fails when the timestamp is not an integer or is more than `toleranceSeconds` away from now (replay guard).
 * Receivers should additionally store X-Tanco-Event-ID and drop duplicates.
 */
export function verifyTancoSignature(
  secret: string,
  timestamp: string | number,
  body: string | Buffer,
  header: string | undefined | null,
  toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
  nowMs = Date.now(),
): boolean {
  if (!header || !secret) return false;
  const ts = typeof timestamp === 'number' ? timestamp : /^\d{1,12}$/.test(timestamp) ? Number(timestamp) : NaN;
  if (!Number.isSafeInteger(ts)) return false;
  if (Math.abs(nowMs / 1000 - ts) > toleranceSeconds) return false;
  const expected = Buffer.from(computeSignature(secret, ts, body), 'hex');
  return header
    .split(/[,\s]+/)
    .map((p) => p.trim())
    .filter((p) => p.startsWith('v1='))
    .some((p) => {
      const got = Buffer.from(p.slice(3), 'hex');
      return got.length === expected.length && timingSafeEqual(got, expected);
    });
}

/* ---------- SSRF guard ---------- */

export class WebhookTargetError extends Error {}

/** Private / loopback / link-local / CGNAT / metadata / reserved ranges (IPv4 + IPv6). */
const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, incl. 169.254.169.254 cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved + broadcast
] as const)
  blocked.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96], // NAT64 (embeds an IPv4 address)
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7], // unique local (incl. fd00:ec2::254 metadata)
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
] as const)
  blocked.addSubnet(net, prefix, 'ipv6');

/** True if the address must never be a webhook target (when private targets are not allowed). */
export function isBlockedAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, '').split('%')[0]!.toLowerCase();
  const family = isIP(ip);
  if (family === 4) return blocked.check(ip, 'ipv4');
  if (family !== 6) return true; // not an IP at all: refuse
  // IPv4-mapped / NAT64 / IPv4-compatible forms: judge the embedded IPv4 address.
  const embedded = /^(?:::ffff:(?:0:)?|64:ff9b::|::)(\d+\.\d+\.\d+\.\d+)$/.exec(ip)?.[1];
  if (embedded) return blocked.check(embedded, 'ipv4');
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
  if (mappedHex) {
    const n = (parseInt(mappedHex[1]!, 16) << 16) | parseInt(mappedHex[2]!, 16);
    return blocked.check([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'), 'ipv4');
  }
  return blocked.check(ip, 'ipv6');
}

export interface TargetPolicy {
  allowPrivate: boolean;
  requireHttps: boolean;
}

/** WEBHOOK_ALLOW_PRIVATE=true|false; unset = allowed outside production. https required in production. */
export function targetPolicy(): TargetPolicy {
  const e = env();
  const allowPrivate = e.WEBHOOK_ALLOW_PRIVATE ? e.WEBHOOK_ALLOW_PRIVATE === 'true' : e.NODE_ENV !== 'production';
  return { allowPrivate, requireHttps: e.NODE_ENV === 'production' };
}

/** Static URL checks (scheme, credentials, port, localhost names). Returns the parsed URL. */
export function checkWebhookUrl(raw: string, policy: TargetPolicy = targetPolicy()): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new WebhookTargetError('URL is not valid');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new WebhookTargetError('Only http and https URLs are allowed');
  if (policy.requireHttps && url.protocol !== 'https:') throw new WebhookTargetError('Webhook URLs must use https');
  if (url.username || url.password) throw new WebhookTargetError('URLs must not contain credentials');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!policy.allowPrivate) {
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal'))
      throw new WebhookTargetError('Private or local addresses are not allowed');
    if (isIP(host) && isBlockedAddress(host)) throw new WebhookTargetError('Private or local addresses are not allowed');
  }
  return url;
}

/** Resolve every A/AAAA record and refuse private ones (unless allowed). */
export async function resolveTarget(url: URL, policy: TargetPolicy = targetPolicy()): Promise<LookupAddress[]> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const ipFamily = isIP(host);
  if (ipFamily) {
    if (!policy.allowPrivate && isBlockedAddress(host)) throw new WebhookTargetError('Private or local addresses are not allowed');
    return [{ address: host, family: ipFamily }];
  }
  const addrs = await new Promise<LookupAddress[]>((resolve, reject) =>
    dnsLookup(host, { all: true, verbatim: true }, (err, a) => (err ? reject(new WebhookTargetError(`Could not resolve ${host}`)) : resolve(a))),
  );
  if (!addrs.length) throw new WebhookTargetError(`Could not resolve ${host}`);
  if (!policy.allowPrivate && addrs.some((a) => isBlockedAddress(a.address)))
    throw new WebhookTargetError('Private or local addresses are not allowed');
  return addrs;
}

/** Full create/update-time validation: static checks + DNS. */
export async function assertSafeWebhookUrl(raw: string, policy: TargetPolicy = targetPolicy()): Promise<URL> {
  const url = checkWebhookUrl(raw, policy);
  await resolveTarget(url, policy);
  return url;
}

export interface PostResult {
  status: number;
  body: string;
}

/**
 * POST with the SSRF guard applied at connect time: the custom lookup re-resolves and re-checks, so the
 * socket goes to a vetted address. Redirects are not followed (3xx = failure). Body read capped.
 */
export async function guardedPost(
  raw: string,
  body: string,
  headers: Record<string, string>,
  opts: { timeoutMs?: number; maxResponseBytes?: number; policy?: TargetPolicy } = {},
): Promise<PostResult> {
  const policy = opts.policy ?? targetPolicy();
  const url = checkWebhookUrl(raw, policy);
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const cap = opts.maxResponseBytes ?? 4096;
  const vetted = await resolveTarget(url, policy);

  // Connect only to the addresses we just vetted (no second, unchecked DNS answer).
  const lookup: LookupFunction = (_host, options, cb) => {
    const all = (options as { all?: boolean }).all;
    if (all) (cb as unknown as (e: Error | null, a: LookupAddress[]) => void)(null, vetted);
    else cb(null, vetted[0]!.address, vetted[0]!.family);
  };

  const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)), 'User-Agent': 'TancoReserve-Webhooks/1.0', ...headers },
    lookup,
    timeout: timeoutMs,
  });
  return new Promise<PostResult>((resolve, reject) => {
    const timer = setTimeout(() => req.destroy(new WebhookTargetError(`Timed out after ${Math.round(timeoutMs / 1000)} s`)), timeoutMs);
    req.on('timeout', () => req.destroy(new WebhookTargetError(`Timed out after ${Math.round(timeoutMs / 1000)} s`)));
    req.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    req.on('response', (res: IncomingMessage) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        if (size >= cap) return;
        chunks.push(c);
        size += c.length;
        if (size >= cap) res.destroy();
      });
      const done = () => {
        clearTimeout(timer);
        resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).subarray(0, cap).toString('utf8') });
      };
      res.on('end', done);
      res.on('close', done);
      res.on('error', done);
    });
    req.end(body);
  });
}
