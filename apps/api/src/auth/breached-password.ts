import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';

const log = new Logger('PasswordBreachCheck');
const RANGE_URL = 'https://api.pwnedpasswords.com/range/';

/**
 * NIST SP 800-63B-4 asks verifiers to reject passwords found in breach corpora. This uses the Pwned Passwords
 * k-anonymity range API: only the first 5 hex characters of the password's SHA-1 leave the server (with response
 * padding on), never the password or its full hash. Fails open on timeout or network errors so sign-up never
 * depends on a third party; the local blocklist in @tanco/shared still applies.
 */
export async function isBreachedPassword(password: string, fetchImpl: typeof fetch = fetch, timeoutMs = 2500): Promise<boolean> {
  const sha1 = createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
  const prefix = sha1.slice(0, 5);
  const suffix = sha1.slice(5);
  try {
    const res = await fetchImpl(RANGE_URL + prefix, { headers: { 'Add-Padding': 'true', 'User-Agent': 'tanco-reserve' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    for (const line of (await res.text()).split('\n')) {
      const [hashSuffix, count] = line.trim().split(':');
      if (hashSuffix === suffix && Number(count) > 0) return true;
    }
    return false;
  } catch (e) {
    log.warn(`breach check skipped: ${(e as Error).message}`);
    return false;
  }
}
