import type { Member } from '@/lib/types';

/**
 * Why a member's role can't be changed (or the member removed) from the UI — mirrors the API rule
 * "never removes/demotes the last OWNER; cannot change own role". null = allowed.
 */
export function roleChangeBlock(m: Pick<Member, 'userId' | 'role'>, members: readonly Pick<Member, 'role'>[], selfUserId: string | undefined): 'self' | 'lastOwner' | null {
  if (selfUserId && m.userId === selfUserId) return 'self';
  if (m.role === 'OWNER' && members.filter((x) => x.role === 'OWNER').length <= 1) return 'lastOwner';
  return null;
}
