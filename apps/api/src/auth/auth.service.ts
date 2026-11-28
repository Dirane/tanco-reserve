import { Inject, Injectable } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { randomInt } from 'node:crypto';
import { PrismaService } from '../db/prisma.service';
import { Errors } from '../common/errors';
import { randomToken, safeEqual, sha256 } from '../common/crypto';
import { env } from '../config/env';
import { EMAIL_SENDER, type EmailSender } from '../integrations/ports';
import { AUTH_PROVIDER, type AuthProvider, type VerifiedIdentity } from './auth-provider';
import type { AuthUser, MembershipView } from './types';

export const MFA_TTL_MS = 5 * 60 * 1000;
export const MFA_MAX_ATTEMPTS = 5;
const BAD_LOGIN = 'Invalid email or password';
// Compared against when the email is unknown, so both paths take the same time.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

export interface SessionResponse {
  accessToken: string;
  user: AuthUser;
  memberships: MembershipView[];
}

/**
 * Login, MFA and "who am I". Uses prisma.system (BYPASSRLS) because the user is not yet
 * scoped to a restaurant and the Membership table is protected by RLS.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(AUTH_PROVIDER) private readonly provider: AuthProvider,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
  ) {}

  get mode() {
    return this.provider.mode;
  }

  private requireSimulated() {
    if (this.provider.mode !== 'simulated')
      throw Errors.policy('Password sign-in is disabled; sign in with your identity provider');
  }

  async login(email: string, password: string): Promise<SessionResponse | { mfaRequired: true; challengeId: string }> {
    this.requireSimulated();
    const user = await this.prisma.system.user.findUnique({ where: { email } });
    const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !user.passwordHash || !ok) throw Errors.unauthenticated(BAD_LOGIN);

    if (user.mfaEnabled) {
      const challengeId = randomToken(18);
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      await this.prisma.system.mfaChallenge.create({
        data: { id: challengeId, userId: user.id, codeHash: this.hashCode(challengeId, code), expiresAt: new Date(Date.now() + MFA_TTL_MS) },
      });
      await this.email.send({
        to: user.email,
        subject: `Your Tanco Reserve sign-in code: ${code}`,
        text: `Hi ${user.name},\n\nYour sign-in code is ${code}. It expires in 5 minutes.\nIf this wasn't you, change your password.`,
        html: `<p>Hi ${escapeHtml(user.name)},</p><p>Your sign-in code is <strong style="font-size:20px;letter-spacing:3px">${code}</strong>. It expires in 5 minutes.</p><p>If this wasn't you, change your password.</p>`,
        tags: { type: 'auth.mfa_code' },
      });
      return { mfaRequired: true, challengeId };
    }
    return this.session(user);
  }

  async verifyMfa(challengeId: string, code: string): Promise<SessionResponse> {
    this.requireSimulated();
    const ch = await this.prisma.system.mfaChallenge.findUnique({ where: { id: challengeId } });
    if (!ch || ch.usedAt || ch.expiresAt < new Date()) throw Errors.unauthenticated('This code has expired. Sign in again.');
    if (ch.attempts >= MFA_MAX_ATTEMPTS) throw Errors.unauthenticated('Too many attempts. Sign in again.');
    if (!safeEqual(ch.codeHash, this.hashCode(ch.id, code))) {
      await this.prisma.system.mfaChallenge.update({ where: { id: ch.id }, data: { attempts: { increment: 1 } } });
      throw Errors.unauthenticated('Incorrect code');
    }
    // Single use, even under concurrent submits.
    const used = await this.prisma.system.mfaChallenge.updateMany({
      where: { id: ch.id, usedAt: null, attempts: { lt: MFA_MAX_ATTEMPTS } },
      data: { usedAt: new Date() },
    });
    if (used.count !== 1) throw Errors.unauthenticated('This code has expired. Sign in again.');
    const user = await this.prisma.system.user.findUnique({ where: { id: ch.userId } });
    if (!user) throw Errors.unauthenticated();
    return this.session(user);
  }

  /** Map a verified token to a local user (null if there is none). */
  async resolveUser(identity: VerifiedIdentity): Promise<AuthUser | null> {
    const db = this.prisma.system;
    let user = identity.userId
      ? await db.user.findUnique({ where: { id: identity.userId } })
      : identity.externalId
        ? await db.user.findUnique({ where: { externalId: identity.externalId } })
        : null;
    // First OIDC login: link an invited user by verified email.
    if (!user && identity.externalId && identity.email) {
      const byEmail = await db.user.findUnique({ where: { email: identity.email } });
      if (byEmail && !byEmail.externalId)
        user = await db.user.update({ where: { id: byEmail.id }, data: { externalId: identity.externalId } });
    }
    return user ? { id: user.id, email: user.email, name: user.name } : null;
  }

  async verifyToken(token: string) {
    return this.provider.verify(token);
  }

  async memberships(userId: string): Promise<MembershipView[]> {
    const rows = await this.prisma.system.membership.findMany({
      where: { userId },
      include: { restaurant: { select: { name: true, slug: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((m) => ({ restaurantId: m.restaurantId, restaurantName: m.restaurant.name, slug: m.restaurant.slug, role: m.role }));
  }

  private async session(user: { id: string; email: string; name: string }): Promise<SessionResponse> {
    const accessToken = await this.provider.issueToken(user);
    return { accessToken, user: { id: user.id, email: user.email, name: user.name }, memberships: await this.memberships(user.id) };
  }

  private hashCode(challengeId: string, code: string) {
    return sha256(`${challengeId}.${code}.${env().JWT_SECRET}`);
  }
}

export function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
