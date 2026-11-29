'use client';
import type { LoginResponse } from '@/lib/types';

/**
 * Stores a session returned by POST /v1/auth/signup in the same place lib/auth.tsx reads it from
 * (sessionStorage `tanco.session.v1`), so a full navigation hydrates the AuthProvider.
 * Workaround until lib/auth.tsx exposes `adoptSession(res)` (requested from the lead).
 */
export function adoptSession(res: LoginResponse): boolean {
  if (!res.accessToken || !res.user) return false;
  const memberships = res.memberships ?? [];
  try {
    window.sessionStorage.setItem(
      'tanco.session.v1',
      JSON.stringify({ accessToken: res.accessToken, user: res.user, memberships, restaurantId: memberships[0]?.restaurantId ?? null }),
    );
    return true;
  } catch {
    return false;
  }
}
