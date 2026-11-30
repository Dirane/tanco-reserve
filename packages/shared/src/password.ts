import { z } from 'zod';

/**
 * Password policy, shared by the API (enforcement) and the web app (live feedback).
 *
 * Follows NIST SP 800-63B-4 §3.1.1.2 and OWASP ASVS 5 §6.2:
 * - length over composition: at least 15 characters (NIST minimum for single-factor passwords), at least 64 allowed;
 * - no "must contain a digit / symbol / capital" rules, no forced periodic changes;
 * - every character counts as one (Unicode code points), spaces allowed, NFKC-normalised before hashing;
 * - reject blocklisted values: common passwords, repetitions, sequences, and context words (name, email, business);
 * - (API, optional) reject passwords found in breach corpora via the Pwned Passwords k-anonymity range API.
 * The upper bound is 64 characters AND 72 bytes, because bcrypt ignores everything after 72 bytes.
 */
export const PASSWORD_MIN_LENGTH = 15;
export const PASSWORD_MAX_LENGTH = 64;
export const PASSWORD_MAX_BYTES = 72;

export type PasswordIssue = 'too_short' | 'too_long' | 'common' | 'repetitive' | 'sequence' | 'personal' | 'breached';

/** English fallbacks; the web app translates by issue code. */
export const PASSWORD_ISSUE_MESSAGES: Record<PasswordIssue, string> = {
  too_short: `Use at least ${PASSWORD_MIN_LENGTH} characters`,
  too_long: `Use ${PASSWORD_MAX_LENGTH} characters or fewer`,
  common: 'This is a common password that attackers try first',
  repetitive: 'Avoid repeated characters or patterns',
  sequence: 'Avoid sequences like abcd, 1234 or qwerty',
  personal: "Don't base it on your name, email or business name",
  breached: 'This password has appeared in a data breach. Choose a different one',
};

/** 0 too short · 1 weak · 2 good · 3 strong · 4 very strong */
export type PasswordScore = 0 | 1 | 2 | 3 | 4;

export interface PasswordCheck {
  ok: boolean;
  issues: PasswordIssue[];
  score: PasswordScore;
  /** Length in characters (code points), as the policy counts it. */
  length: number;
}

/** Applied before hashing and before comparing, so the same passphrase typed on different keyboards matches. */
export const normalizePassword = (pw: string) => pw.normalize('NFKC');

/**
 * Words that make up the most common passwords (from public breach-frequency lists) plus product words.
 * A password is "common" when, after removing digits, separators and l33t substitutions, it is made only of these.
 */
const BLOCKED_WORDS = [
  'password', 'passwort', 'motdepasse', 'contrasena', 'pass', 'qwerty', 'qwertz', 'azerty', 'uiop', 'asdf', 'ghjkl', 'zxcvbnm', 'qaz', 'wsx', 'edc',
  'letmein', 'welcome', 'iloveyou', 'admin', 'administrator', 'login', 'user', 'root', 'master', 'secret', 'changeme', 'default', 'guest', 'test',
  'abc', 'monkey', 'dragon', 'football', 'baseball', 'soccer', 'sunshine', 'princess', 'shadow', 'superman', 'batman', 'starwars', 'trustno',
  'hello', 'freedom', 'whatever', 'charlie', 'michael', 'jordan', 'access', 'flower', 'love', 'god', 'money', 'computer', 'internet',
  'tanco', 'reserve', 'reservation', 'booking', 'book', 'demo', 'dashboard', 'summer', 'winter', 'spring', 'autumn',
  'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
];
const BLOCKED = new Set(BLOCKED_WORDS);
const BLOCKED_MAX = Math.max(...BLOCKED_WORDS.map((w) => w.length));
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', $: 's', '!': 'i', '+': 't' };

const chars = (s: string) => Array.from(s);
const lettersOnly = (s: string) => s.toLowerCase().replace(/[^\p{L}]/gu, '');

/** True if `s` can be split entirely into blocklisted words. */
function onlyBlockedWords(s: string): boolean {
  if (!s) return true;
  const ok: boolean[] = Array(s.length + 1).fill(false);
  ok[0] = true;
  for (let i = 1; i <= s.length; i++)
    for (let j = Math.max(0, i - BLOCKED_MAX); j < i && !ok[i]; j++) if (ok[j] && BLOCKED.has(s.slice(j, i))) ok[i] = true;
  return ok[s.length]!;
}

function isCommon(pw: string): boolean {
  const lower = pw.toLowerCase();
  const plain = lettersOnly(lower);
  const deLeet = lettersOnly(chars(lower).map((c) => LEET[c] ?? c).join(''));
  // Mostly digits/symbols with a few letters (e.g. "123456789012345a") is as weak as a common word.
  if (plain.length < 4 && deLeet.length < 4) return true;
  return onlyBlockedWords(plain) || onlyBlockedWords(deLeet);
}

function isRepetitive(pw: string): boolean {
  const c = chars(pw.toLowerCase());
  if (new Set(c).size < 5) return true;
  // A short unit repeated: "abcabcabcabcabc", "ab12ab12ab12ab12"
  for (let unit = 1; unit <= 6; unit++) {
    if (c.length < unit * 3) break;
    let same = 0;
    for (let i = unit; i < c.length; i++) if (c[i] === c[i - unit]) same++;
    if (same >= (c.length - unit) * 0.8) return true;
  }
  return false;
}

/** Longest run of consecutive code points going up or down by one ("abcdef", "987654"). */
function isSequence(pw: string): boolean {
  const cp = chars(pw.toLowerCase()).map((c) => c.codePointAt(0)!);
  let best = 1;
  for (const dir of [1, -1]) {
    let run = 1;
    for (let i = 1; i < cp.length; i++) {
      run = cp[i]! - cp[i - 1]! === dir ? run + 1 : 1;
      best = Math.max(best, run);
    }
  }
  return best >= Math.max(6, Math.ceil(cp.length * 0.6));
}

/** Context words: email local part and domain label, person and business names, split into words of 3+ letters. */
export function passwordContextWords(context: (string | null | undefined)[]): string[] {
  const words = new Set<string>();
  for (const raw of context) {
    if (!raw) continue;
    const v = raw.toLowerCase();
    const [local, domain] = v.split('@');
    const parts = [v, local ?? '', (domain ?? '').split('.')[0] ?? ''];
    for (const p of parts) {
      const whole = lettersOnly(p);
      if (whole.length >= 3) words.add(whole);
      for (const w of p.split(/[^\p{L}]+/u)) if (w.length >= 3) words.add(w);
    }
  }
  return [...words].sort((a, b) => b.length - a.length);
}

function isPersonal(pw: string, context: (string | null | undefined)[]): boolean {
  const words = passwordContextWords(context);
  if (!words.length) return false;
  let rest = pw.toLowerCase().replace(/[\s._\-+]/g, '');
  let hit = false;
  for (const w of words)
    if (rest.includes(w)) {
      hit = true;
      rest = rest.split(w).join('');
    }
  // Using a name inside a long passphrase is fine; a password that is mostly personal info is not.
  return hit && chars(rest.replace(/\d/g, '')).length < 10;
}

/**
 * Checks a new password against the policy. `context` = values the user typed elsewhere in the form
 * (email, own name, business name), which must not make up the password.
 */
export function checkPassword(password: string, context: (string | null | undefined)[] = []): PasswordCheck {
  const pw = normalizePassword(password);
  const length = chars(pw).length;
  const issues: PasswordIssue[] = [];
  if (length < PASSWORD_MIN_LENGTH) issues.push('too_short');
  if (length > PASSWORD_MAX_LENGTH || new TextEncoder().encode(pw).length > PASSWORD_MAX_BYTES) issues.push('too_long');
  if (length > 0) {
    if (isCommon(pw)) issues.push('common');
    else if (isRepetitive(pw)) issues.push('repetitive');
    else if (isSequence(pw)) issues.push('sequence');
    if (isPersonal(pw, context)) issues.push('personal');
  }
  const ok = issues.length === 0;
  const words = pw.trim().split(/\s+/).filter((w) => w.length >= 3).length;
  let score: PasswordScore;
  if (length < PASSWORD_MIN_LENGTH && !issues.some((i) => i !== 'too_short')) score = length >= 8 ? 1 : 0;
  else if (!ok) score = 1;
  else if (length >= 24 || (length >= 20 && words >= 4)) score = 4;
  else if (length >= 19 || words >= 3) score = 3;
  else score = 2;
  return { ok, issues, score, length };
}

/** zod refinement for a new password field; pass context fields from the same object when available. */
export function refineNewPassword(value: string, ctx: z.RefinementCtx, path: (string | number)[], context: (string | null | undefined)[] = []) {
  for (const issue of checkPassword(value, context).issues) {
    // newPasswordSchema's min/max already reported these (UTF-16 length); only add what they can't see.
    if (issue === 'too_short' && value.length < PASSWORD_MIN_LENGTH) continue;
    if (issue === 'too_long' && value.length > PASSWORD_MAX_LENGTH) continue;
    ctx.addIssue({ code: 'custom', path, message: PASSWORD_ISSUE_MESSAGES[issue], params: { passwordIssue: issue } });
  }
}

/** A new password field. Object schemas add `refineNewPassword` with their context fields. */
export const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, PASSWORD_ISSUE_MESSAGES.too_short)
  .max(PASSWORD_MAX_LENGTH, PASSWORD_ISSUE_MESSAGES.too_long)
  .describe(`${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} characters (max ${PASSWORD_MAX_BYTES} bytes). No composition rules; common, repetitive, sequential and personal passwords are rejected.`);
