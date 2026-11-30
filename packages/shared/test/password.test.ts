import { describe, expect, it } from 'vitest';
import { checkPassword, passwordChangeSchema, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, signupSchema } from '../src';

const issues = (pw: string, ctx: string[] = []) => checkPassword(pw, ctx).issues;

describe('password policy (NIST SP 800-63B-4 / OWASP ASVS 5)', () => {
  it('accepts long passphrases with no composition rules, including spaces and any script', () => {
    for (const pw of ['river lamp orange cloud', 'correct-horse-battery', 'mango tree by the old well', 'café olé été soleil', 'ndolé et plantains mûrs'])
      expect(checkPassword(pw)).toMatchObject({ ok: true, issues: [] });
  });

  it(`requires ${PASSWORD_MIN_LENGTH}+ characters, counting each character once`, () => {
    expect(issues('river lamp ora')).toContain('too_short');
    expect(issues('river lamp oran')).toEqual([]);
    expect(checkPassword('🌴🌴🌴').length).toBe(3);
  });

  it(`allows up to ${PASSWORD_MAX_LENGTH} characters and 72 bytes (bcrypt limit)`, () => {
    expect(issues('a quiet harbor at dawn with gulls drifting over the grey water')).not.toContain('too_long');
    expect(issues('x'.repeat(PASSWORD_MAX_LENGTH + 1))).toContain('too_long');
    expect(issues('é'.repeat(40))).toContain('too_long'); // 40 characters but 80 bytes
  });

  it('rejects common passwords, even padded with digits or l33t', () => {
    for (const pw of ['password1234567', 'P@ssw0rdP@ssw0rd', 'qwertyuiop12345', 'iloveyou2024!!!', 'tancoreserve2026', '123456789012345', 'welcome-welcome'])
      expect(issues(pw), pw).toContain('common');
  });

  it('rejects repetition and sequences', () => {
    expect(issues('aaaaaaaaaaaaaaaa')).toContain('repetitive');
    expect(issues('xyzxyzxyzxyzxyzxyz')).toContain('repetitive');
    expect(issues('abcdefghijklmnop')).toContain('sequence');
  });

  it('rejects passwords made of the user\'s own details, but allows a name inside a real passphrase', () => {
    const ctx = ['lena.owner@luxehair.test', 'Lena Owner', 'Luxe Hair Studio'];
    expect(issues('LenaOwner2026!!', ctx)).toContain('personal');
    expect(issues('luxehairstudio99', ctx)).toContain('personal');
    expect(issues('lena loves blue mountains', ctx)).toEqual([]);
  });

  it('scores strength for the meter', () => {
    expect(checkPassword('').score).toBe(0);
    expect(checkPassword('password1234567').score).toBe(1);
    expect(checkPassword('maple ink rover').score).toBeGreaterThanOrEqual(2);
    expect(checkPassword('mango tree by the old well').score).toBe(4);
  });

  it('is enforced by the signup and password-change schemas', () => {
    const base = { businessName: 'Luxe Hair Studio', industry: 'salon', timeZone: 'UTC', currency: 'USD', ownerName: 'Lena Owner', email: 'lena@luxe.test' };
    expect(signupSchema.safeParse({ ...base, password: 'river lamp orange cloud' }).success).toBe(true);
    const bad = signupSchema.safeParse({ ...base, password: 'luxehairstudio2026' });
    expect(bad.success).toBe(false);
    expect(bad.error!.issues[0]!.path).toEqual(['password']);
    expect(passwordChangeSchema.safeParse({ currentPassword: 'x', newPassword: 'password1234567' }).success).toBe(false);
    expect(passwordChangeSchema.safeParse({ currentPassword: 'x', newPassword: 'river lamp orange cloud' }).success).toBe(true);
  });
});
