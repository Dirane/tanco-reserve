import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isBreachedPassword } from '../src/auth/breached-password';

/** Breached-password check (k-anonymity): only a 5-char SHA-1 prefix is sent; fail open on errors. */
describe('isBreachedPassword', () => {
  const pw = 'river lamp orange cloud';
  const sha1 = createHash('sha1').update(pw).digest('hex').toUpperCase();
  const stub = (body: string, status = 200) => {
    const calls: string[] = [];
    const f = (async (url: string | URL) => {
      calls.push(String(url));
      return new Response(body, { status });
    }) as typeof fetch;
    return { f, calls };
  };

  it('sends only the 5-character hash prefix and finds a breached suffix', async () => {
    const { f, calls } = stub(`0000000000000000000000000000000000A:0\r\n${sha1.slice(5)}:42\r\n`);
    expect(await isBreachedPassword(pw, f)).toBe(true);
    expect(calls).toEqual([`https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`]);
    expect(calls[0]).not.toContain(sha1.slice(5));
  });

  it('ignores padding entries (count 0) and unknown suffixes', async () => {
    expect(await isBreachedPassword(pw, stub(`${sha1.slice(5)}:0\r\nABCDEF0123456789ABCDEF0123456789ABC:3`).f)).toBe(false);
  });

  it('fails open when the service is down', async () => {
    expect(await isBreachedPassword(pw, stub('', 503).f)).toBe(false);
    const broken = (async () => { throw new Error('ENOTFOUND'); }) as typeof fetch;
    expect(await isBreachedPassword(pw, broken)).toBe(false);
  });
});
