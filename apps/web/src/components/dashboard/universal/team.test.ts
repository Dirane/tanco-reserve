import { describe, expect, it } from 'vitest';
import { lockedUntilFrom } from './lockout';
import { roleChangeBlock } from './team';

describe('team role rules', () => {
  const members = [
    { userId: 'u1', role: 'OWNER' as const },
    { userId: 'u2', role: 'MANAGER' as const },
  ];
  it('blocks own role and the last owner', () => {
    expect(roleChangeBlock('OWNER', members[0]!, members, 'u1')).toBe('self');
    expect(roleChangeBlock('OWNER', members[0]!, members, 'u9')).toBe('lastOwner');
    expect(roleChangeBlock('OWNER', members[1]!, members, 'u1')).toBeNull();
    expect(roleChangeBlock('OWNER', members[0]!, [...members, { userId: 'u3', role: 'OWNER' }], 'u3')).toBeNull();
  });

  it('managers manage managers and hosts only; hosts manage nobody', () => {
    const team = [...members, { userId: 'u3', role: 'HOST' as const }, { userId: 'u4', role: 'MANAGER' as const }];
    expect(roleChangeBlock('MANAGER', team[0]!, team, 'u2')).toBe('ownerOnly');
    expect(roleChangeBlock('MANAGER', team[1]!, team, 'u2')).toBe('self');
    expect(roleChangeBlock('MANAGER', team[2]!, team, 'u2')).toBeNull();
    expect(roleChangeBlock('MANAGER', team[3]!, team, 'u2')).toBeNull();
    expect(roleChangeBlock('HOST', team[3]!, team, 'u3')).toBe('noAccess');
  });
});

describe('login lockout', () => {
  const now = Date.parse('2027-01-01T10:00:00Z');
  it('reads retry_after_seconds, lockedUntil, or defaults to 15 minutes', () => {
    expect(lockedUntilFrom({ retry_after_seconds: 900 }, now)).toBe(now + 900_000);
    expect(lockedUntilFrom({ lockedUntil: '2027-01-01T10:05:00Z' }, now)).toBe(now + 300_000);
    expect(lockedUntilFrom({}, now)).toBe(now + 900_000);
  });
});
