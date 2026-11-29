import type { PublicSession } from '@/lib/types-public';

export function instructorName(s: Pick<PublicSession, 'instructor'>): string | null {
  if (!s.instructor) return null;
  return typeof s.instructor === 'string' ? s.instructor : s.instructor.name ?? null;
}

/** Seats-left share 0..1 for the meter (0 when capacity is unknown). */
export function seatsShare(remaining: number, capacity: number): number {
  if (!capacity || capacity <= 0) return 0;
  return Math.min(1, Math.max(0, remaining / capacity));
}
