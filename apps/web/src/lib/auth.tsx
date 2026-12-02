'use client';
/**
 * Staff session (MVP): the access token lives in memory and in sessionStorage (per tab,
 * cleared when the tab closes). Every admin request gets `Authorization` and the chosen
 * `X-Tenant-Id` via lib/api.ts.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiFetch, setAuthContext, setUnauthorizedHandler } from './api';
import type { AuthUser, LoginResponse, Membership, Role } from './types';

const STORAGE_KEY = 'tanco.session.v1';

interface Session {
  accessToken: string;
  user: AuthUser;
  memberships: Membership[];
  tenantId: string | null;
  /** Tanco operator (platform console). */
  platformAdmin?: boolean;
  /** Platform console privileges; empty for business staff. */
  platformPermissions?: string[];
  /** Temporary password in use: the user must set their own first. */
  mustChangePassword?: boolean;
}

interface AuthContextValue {
  ready: boolean;
  session: Session | null;
  membership: Membership | null;
  role: Role | null;
  login: (email: string, password: string) => Promise<{ mfaRequired: true; challengeId: string } | { mfaRequired: false; memberships: Membership[] }>;
  verifyMfa: (challengeId: string, code: string) => Promise<Membership[]>;
  logout: () => Promise<void>;
  switchTenant: (tenantId: string) => void;
  /** Replace the session with one the API returned (e.g. after a password change, which revokes older tokens). */
  adoptSession: (res: LoginResponse) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readStored(): Session | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

function writeStored(s: Session | null) {
  try {
    if (s) window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    else window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable: session stays in memory only */
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const queryClient = useQueryClient();

  const apply = useCallback((s: Session | null) => {
    setAuthContext(s?.accessToken ?? null, s?.tenantId ?? null);
    writeStored(s);
    setSession(s);
  }, []);

  useEffect(() => {
    const stored = readStored();
    setAuthContext(stored?.accessToken ?? null, stored?.tenantId ?? null);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate from sessionStorage once on mount
    setSession(stored);
    setReady(true);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      apply(null);
      queryClient.clear();
    });
    return () => setUnauthorizedHandler(undefined);
  }, [apply, queryClient]);

  const finish = useCallback(
    (res: LoginResponse) => {
      if (!res.accessToken || !res.user) throw new Error('Unexpected login response');
      const memberships = res.memberships ?? [];
      queryClient.clear();
      apply(sessionFrom(res, memberships[0]?.tenantId ?? null));
      return memberships;
    },
    [apply, queryClient],
  );

  const login = useCallback<AuthContextValue['login']>(
    async (email, password) => {
      const res = await apiFetch<LoginResponse>('/v1/auth/login', { method: 'POST', body: { email, password } });
      if (res.mfaRequired && res.challengeId) return { mfaRequired: true, challengeId: res.challengeId };
      return { mfaRequired: false, memberships: finish(res) };
    },
    [finish],
  );

  const verifyMfa = useCallback<AuthContextValue['verifyMfa']>(
    async (challengeId, code) => {
      const res = await apiFetch<LoginResponse>('/v1/auth/mfa/verify', { method: 'POST', body: { challengeId, code } });
      return finish(res);
    },
    [finish],
  );

  const logout = useCallback(async () => {
    try {
      await apiFetch('/v1/auth/logout', { method: 'POST' });
    } catch {
      /* ignore: token may already be invalid */
    }
    apply(null);
    queryClient.clear();
  }, [apply, queryClient]);

  const adoptSession = useCallback(
    (res: LoginResponse) => {
      // Keep the business the user was working in when they are still a member of it.
      const keep = session?.tenantId && res.memberships?.some((m) => m.tenantId === session.tenantId) ? session.tenantId : null;
      apply(sessionFrom(res, keep ?? res.memberships?.[0]?.tenantId ?? null));
    },
    [apply, session],
  );

  const switchTenant = useCallback(
    (tenantId: string) => {
      if (!session) return;
      queryClient.removeQueries({ queryKey: ['admin'] });
      apply({ ...session, tenantId });
    },
    [apply, queryClient, session],
  );

  const membership = useMemo(
    () => session?.memberships.find((m) => m.tenantId === session.tenantId) ?? session?.memberships[0] ?? null,
    [session],
  );

  const value = useMemo<AuthContextValue>(
    () => ({ ready, session, membership, role: membership?.role ?? null, login, verifyMfa, logout, switchTenant, adoptSession }),
    [ready, session, membership, login, verifyMfa, logout, switchTenant, adoptSession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

function sessionFrom(res: LoginResponse, tenantId: string | null): Session {
  if (!res.accessToken || !res.user) throw new Error('Unexpected login response');
  return {
    accessToken: res.accessToken,
    user: res.user,
    memberships: res.memberships ?? [],
    tenantId,
    platformAdmin: !!res.platformAdmin,
    platformPermissions: res.platformPermissions ?? [],
    mustChangePassword: !!res.mustChangePassword,
  };
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

/** Role helpers mirroring the contract: All / Mgr / Own. */
export function canManage(role: Role | null) {
  return role === 'OWNER' || role === 'MANAGER';
}
export function isOwner(role: Role | null) {
  return role === 'OWNER';
}
