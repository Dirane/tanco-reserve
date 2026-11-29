import { describe, expect, it } from 'vitest';
import { lockedUntilFrom } from './lockout';
import { roleChangeBlock } from './team';

describe('team role rules', () => {
  const members = [
    { userId: 'u1', role: 'OWNER' as const },
    { userId: 'u2', role: 'MANAGER' as const },
  ];
  it('blocks own role and the last owner', () => {
    expect(roleChangeBlock(members[0]!, members, 'u1')).toBe('self');
    expect(roleChangeBlock(members[0]!, members, 'u9')).toBe('lastOwner');
    expect(roleChangeBlock(members[1]!, members, 'u1')).toBeNull();
    expect(roleChangeBlock(members[0]!, [...members, { userId: 'u3', role: 'OWNER' }], 'u3')).toBeNull();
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
