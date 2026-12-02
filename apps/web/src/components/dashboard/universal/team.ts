import { memberChangeBlock, type MemberChangeBlock, type Role } from '@tanco/shared';
import type { Member } from '@/lib/types';

/**
 * Why the signed-in person can't change this member's role or remove them (null = allowed).
 * Same rules the API enforces (see @tanco/shared team.ts): owners manage everyone; managers manage managers and
 * hosts only; nobody changes themselves; the last owner stays.
 */
export function roleChangeBlock(
  actor: Role | null | undefined,
  m: Pick<Member, 'userId' | 'role'>,
  members: readonly Pick<Member, 'role'>[],
  selfUserId: string | undefined,
): MemberChangeBlock | null {
  return memberChangeBlock(actor, m, members, selfUserId);
}
