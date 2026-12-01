import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTVerifyGetKey } from 'jose';
import { env } from '../config/env';

export const AUTH_PROVIDER = Symbol('AUTH_PROVIDER');

/** What a verified access token tells us about the caller. */
export interface VerifiedIdentity {
  /** Local User.id (simulated mode). */
  userId?: string;
  /** Subject at the identity provider, matched to User.externalId (oidc mode). */
  externalId?: string;
  email?: string;
  /** When the token was issued, in epoch milliseconds (simulated tokens carry iat_ms; others use iat × 1000). */
  issuedAtMs?: number;
}

/**
 * Auth adapter, chosen by AUTH_MODE:
 *  - simulated: the API checks passwords itself and signs HS256 tokens (issuer tanco-sim).
 *  - oidc:      an external IdP (Auth0, Cognito, ...) signs RS256 tokens; we only verify them.
 */
export interface AuthProvider {
  readonly mode: 'simulated' | 'oidc';
  /** Only the simulated provider can mint tokens. */
  issueToken(user: { id: string; email: string }): Promise<string>;
  verify(token: string): Promise<VerifiedIdentity>;
}

export const SIM_ISSUER = 'tanco-sim';
export const TOKEN_TTL = '12h';

export class SimulatedAuthProvider implements AuthProvider {
  readonly mode = 'simulated' as const;
  private readonly secret = new TextEncoder().encode(env().JWT_SECRET);

  issueToken(user: { id: string; email: string }) {
    // iat has one-second resolution; iat_ms lets a password change revoke tokens issued earlier in the same second.
    return new SignJWT({ email: user.email, iat_ms: Date.now() })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(user.id)
      .setIssuer(SIM_ISSUER)
      .setIssuedAt()
      .setExpirationTime(TOKEN_TTL)
      .sign(this.secret);
  }

  async verify(token: string): Promise<VerifiedIdentity> {
    const { payload } = await jwtVerify(token, this.secret, { issuer: SIM_ISSUER, algorithms: ['HS256'] });
    if (!payload.sub) throw new Error('Token has no subject');
    const issuedAtMs = typeof payload.iat_ms === 'number' ? payload.iat_ms : payload.iat !== undefined ? payload.iat * 1000 : undefined;
    return { userId: payload.sub, email: typeof payload.email === 'string' ? payload.email : undefined, issuedAtMs };
  }
}

export class OidcAuthProvider implements AuthProvider {
  readonly mode = 'oidc' as const;
  private readonly jwks: JWTVerifyGetKey;
  private readonly issuer: string;
  private readonly audience: string;

  constructor() {
    const e = env();
    if (!e.OIDC_ISSUER || !e.OIDC_AUDIENCE) throw new Error('AUTH_MODE=oidc requires OIDC_ISSUER and OIDC_AUDIENCE');
    this.issuer = e.OIDC_ISSUER;
    this.audience = e.OIDC_AUDIENCE;
    const base = e.OIDC_ISSUER.replace(/\/+$/, '');
    this.jwks = createRemoteJWKSet(new URL(`${base}/.well-known/jwks.json`));
  }

  issueToken(): Promise<string> {
    throw new Error('OIDC mode: tokens are issued by the identity provider');
  }

  async verify(token: string): Promise<VerifiedIdentity> {
    const { payload } = await jwtVerify(token, this.jwks, {
      issuer: this.issuer,
      audience: this.audience,
      algorithms: ['RS256'],
    });
    if (!payload.sub) throw new Error('Token has no subject');
    const email = payload.email ?? payload['https://tanco.app/email'];
    return { externalId: payload.sub, email: typeof email === 'string' ? email : undefined, issuedAtMs: payload.iat !== undefined ? payload.iat * 1000 : undefined };
  }
}
