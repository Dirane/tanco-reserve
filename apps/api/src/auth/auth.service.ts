import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type User } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { randomInt } from 'node:crypto';
import { checkPassword, normalizePassword, normalizePlatformPermissions, type PlatformPermission, PASSWORD_ISSUE_MESSAGES, restaurantTemplateV1, slugify, type SignupInput } from '@tanco/shared';
import { PrismaService } from '../db/prisma.service';
import { Errors } from '../common/errors';
import { randomToken, safeEqual, sha256 } from '../common/crypto';
import { env } from '../config/env';
import { assertZone, isUniqueViolation } from '../admin/admin.util';
import { EMAIL_SENDER, type EmailSender } from '../integrations/ports';
import { AUTH_PROVIDER, type AuthProvider, type VerifiedIdentity } from './auth-provider';
import type { AuthUser, MembershipDetail, MembershipView } from './types';
import { isBreachedPassword } from './breached-password';

export const MFA_TTL_MS = 5 * 60 * 1000;
export const MFA_MAX_ATTEMPTS = 5;
const BAD_LOGIN = 'Invalid email or password';
/** Same answer whether or not the email exists (no account enumeration beyond what login reveals). */
const SIGNUP_REFUSED = 'We could not create an account with these details. If you already use Tanco Reserve, sign in instead.';
export const BCRYPT_ROUNDS = 10;
// Compared against when the email is unknown, so both paths take the same time.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

export interface SessionResponse {
  accessToken: string;
  user: AuthUser;
  memberships: MembershipView[];
  /** Invited users sign in with a temporary password and must set their own first. */
  mustChangePassword: boolean;
  /** Tanco operator: may open the platform console (/platform). */
  platformAdmin: boolean;
  /** Platform console privileges (empty for business staff). */
  platformPermissions: PlatformPermission[];
}

/** AuthGuard view of the caller: the public AuthUser plus flags the guard enforces. */
export interface ResolvedUser extends AuthUser {
  mustChangePassword: boolean;
}

/**
 * Login, MFA and "who am I". Uses prisma.system (BYPASSRLS) because the user is not yet
 * scoped to a tenant and the Membership table is protected by RLS.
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
    // Always run one bcrypt compare (unknown email, locked account, wrong password take the same time).
    const ok = await bcrypt.compare(normalizePassword(password), user?.passwordHash ?? DUMMY_HASH);
    const now = new Date();
    if (user?.lockedUntil && user.lockedUntil > now) throw Errors.accountLocked(Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 1000));
    if (!user || !user.passwordHash || !ok) {
      if (user) await this.recordFailedLogin(user, now);
      throw Errors.unauthenticated(BAD_LOGIN);
    }
    if (user.failedLogins > 0 || user.lockedUntil)
      await this.prisma.system.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null } });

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

  /**
   * Consecutive failures: after LOGIN_MAX_FAILURES the account locks for LOGIN_LOCK_MINUTES (423 ACCOUNT_LOCKED).
   * The counter is incremented atomically; the lock resets it so the next window starts fresh.
   */
  private async recordFailedLogin(user: User, now: Date) {
    const e = env();
    const u = await this.prisma.system.user.update({ where: { id: user.id }, data: { failedLogins: { increment: 1 } } });
    if (u.failedLogins >= e.LOGIN_MAX_FAILURES) {
      const lockedUntil = new Date(now.getTime() + e.LOGIN_LOCK_MINUTES * 60_000);
      await this.prisma.system.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil } });
      throw Errors.accountLocked(e.LOGIN_LOCK_MINUTES * 60);
    }
  }

  /**
   * Self-service onboarding (spec §3 step 1-2): DRAFT tenant + OWNER membership + booking rules with the
   * chosen currency. The owner gets MFA on (spec §13: MFA required for tenant owners); this first session
   * is returned directly so the setup wizard can continue.
   */
  async signup(input: SignupInput): Promise<SessionResponse> {
    this.requireSimulated();
    assertZone(input.timeZone);
    await this.assertNotBreached(input.password, 'password');
    // Hash first: the duplicate-email path costs the same as a successful signup.
    const passwordHash = await bcrypt.hash(normalizePassword(input.password), BCRYPT_ROUNDS);
    const db = this.prisma.system;
    if (await db.user.findUnique({ where: { email: input.email }, select: { id: true } })) throw Errors.policy(SIGNUP_REFUSED);

    const base = slugify(input.businessName);
    for (let attempt = 0; attempt < 6; attempt++) {
      const slug = attempt === 0 ? base : attempt < 4 ? `${base}-${attempt + 1}` : `${base}-${randomToken(3).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`;
      if (await db.tenant.findUnique({ where: { slug }, select: { id: true } })) continue;
      try {
        const { user } = await db.$transaction(async (tx) => {
          const u = await tx.user.create({ data: { email: input.email, name: input.ownerName, passwordHash, mfaEnabled: true } });
          const r = await tx.tenant.create({
            data: { slug, name: input.businessName, timeZone: input.timeZone, industry: input.industry, status: 'DRAFT', email: input.email, publicKey: `pk_${randomToken(18)}` },
          });
          await tx.membership.create({ data: { tenantId: r.id, userId: u.id, role: 'OWNER' } });
          const rules = restaurantTemplateV1.rules;
          await tx.bookingRules.create({ data: { tenantId: r.id, currency: input.currency, turnTimes: rules.turnTimes } });
          await tx.auditLog.create({
            data: {
              tenantId: r.id,
              actorType: 'USER',
              actorId: u.id,
              action: 'tenant.signed_up',
              entity: 'Tenant',
              entityId: r.id,
              before: Prisma.JsonNull,
              after: { slug, industry: input.industry, timeZone: input.timeZone, currency: input.currency, status: 'DRAFT' },
            },
          });
          return { user: u };
        });
        return this.session(user);
      } catch (e) {
        if (!isUniqueViolation(e)) throw e;
        const target = String((e as Prisma.PrismaClientKnownRequestError).meta?.target ?? '');
        if (target.includes('email')) throw Errors.policy(SIGNUP_REFUSED);
        // slug (or publicKey) raced: try the next candidate
      }
    }
    throw Errors.policy('Could not choose a unique web address for this business, try a different name');
  }

  async mustChangePassword(userId: string) {
    const u = await this.prisma.system.user.findUnique({ where: { id: userId }, select: { mustChangePassword: true } });
    return u?.mustChangePassword ?? false;
  }

  /** Change the caller's own password (also clears mustChangePassword). */
  private async assertNotBreached(password: string, path: string) {
    if (env().PASSWORD_BREACH_CHECK !== 'pwned') return;
    if (await isBreachedPassword(normalizePassword(password)))
      throw Errors.validation([{ path, message: PASSWORD_ISSUE_MESSAGES.breached }]);
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string) {
    this.requireSimulated();
    const db = this.prisma.system;
    const user = await db.user.findUnique({ where: { id: userId } });
    if (!user) throw Errors.unauthenticated();
    const ok = await bcrypt.compare(normalizePassword(currentPassword), user.passwordHash ?? DUMMY_HASH);
    if (!ok || !user.passwordHash) throw Errors.policy('Your current password is not correct', { field: 'currentPassword' });
    // Context-specific words (NIST SP 800-63B-4): the schema can't see the user's email and name, so check here.
    const personal = checkPassword(newPassword, [user.email, user.name]).issues.filter((i) => i === 'personal');
    if (personal.length) throw Errors.validation([{ path: 'newPassword', message: PASSWORD_ISSUE_MESSAGES.personal }]);
    await this.assertNotBreached(newPassword, 'newPassword');
    const passwordHash = await bcrypt.hash(normalizePassword(newPassword), BCRYPT_ROUNDS);
    await db.$transaction(async (tx) => {
      // Revoke every token issued before this instant (millisecond precision); the caller gets a fresh session below.
      const tokensValidAfter = new Date();
      await tx.user.update({ where: { id: userId }, data: { passwordHash, mustChangePassword: false, failedLogins: 0, lockedUntil: null, tokensValidAfter } });
      const ms = await tx.membership.findMany({ where: { userId }, select: { tenantId: true } });
      if (ms.length)
        await tx.auditLog.createMany({
          data: ms.map((m) => ({ tenantId: m.tenantId, actorType: 'USER', actorId: userId, action: 'user.password_changed', entity: 'User', entityId: userId, before: Prisma.JsonNull, after: Prisma.JsonNull })),
        });
    });
    return this.session({ ...user, mustChangePassword: false });
  }

  /* ---------- Your account ---------- */

  /** The signed-in person's own account (any user: business staff or Tanco staff). */
  async account(userId: string) {
    const u = await this.prisma.system.user.findUnique({ where: { id: userId } });
    if (!u) throw Errors.unauthenticated();
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      mfaEnabled: u.mfaEnabled,
      /** Two-step sign-in can't be turned off for Tanco staff and business owners. */
      mfaRequired: u.isPlatformAdmin || (await this.prisma.system.membership.count({ where: { userId, role: 'OWNER' } })) > 0,
      lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
      createdAt: u.createdAt.toISOString(),
      platformAdmin: u.isPlatformAdmin,
      platformPermissions: u.isPlatformAdmin ? normalizePlatformPermissions(u.platformPermissions) : [],
      memberships: (await this.membershipDetails(userId)).map((m) => ({ tenantId: m.tenantId, name: m.name, role: m.role })),
    };
  }

  /** Change your display name. Returns a fresh session (the name is in it). */
  async updateAccount(userId: string, name: string) {
    const db = this.prisma.system;
    const before = await db.user.findUnique({ where: { id: userId } });
    if (!before) throw Errors.unauthenticated();
    const user = await db.$transaction(async (tx) => {
      const u = await tx.user.update({ where: { id: userId }, data: { name } });
      const ms = await tx.membership.findMany({ where: { userId }, select: { tenantId: true } });
      if (ms.length && before.name !== name)
        await tx.auditLog.createMany({
          data: ms.map((m) => ({ tenantId: m.tenantId, actorType: 'USER', actorId: userId, action: 'user.updated', entity: 'User', entityId: userId, before: { name: before.name }, after: { name } })),
        });
      return u;
    });
    return this.session(user);
  }

  /** Sign out every other device: older tokens stop working; this browser gets a fresh session. */
  async signOutOthers(userId: string) {
    const db = this.prisma.system;
    const user = await db.$transaction(async (tx) => {
      const u = await tx.user.update({ where: { id: userId }, data: { tokensValidAfter: new Date() } });
      const ms = await tx.membership.findMany({ where: { userId }, select: { tenantId: true } });
      if (ms.length)
        await tx.auditLog.createMany({
          data: ms.map((m) => ({ tenantId: m.tenantId, actorType: 'USER', actorId: userId, action: 'user.signed_out_elsewhere', entity: 'User', entityId: userId, before: Prisma.JsonNull, after: Prisma.JsonNull })),
        });
      return u;
    });
    // Same millisecond as the cut-off would be rejected: issue the new token just after it.
    await new Promise((r) => setTimeout(r, 2));
    return this.session(user);
  }

  /** Map a verified token to a local user (null if there is none). */
  async resolveUser(identity: VerifiedIdentity): Promise<ResolvedUser | null> {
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
    if (!user) return null;
    // Revoked: issued before the last password change.
    if (user.tokensValidAfter && (identity.issuedAtMs === undefined || identity.issuedAtMs < user.tokensValidAfter.getTime())) return null;
    return { id: user.id, email: user.email, name: user.name, mustChangePassword: user.mustChangePassword };
  }

  async verifyToken(token: string) {
    return this.provider.verify(token);
  }

  async memberships(userId: string): Promise<MembershipView[]> {
    const rows = await this.prisma.system.membership.findMany({
      where: { userId },
      include: { tenant: { select: { name: true, slug: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((m) => ({ tenantId: m.tenantId, tenantName: m.tenant.name, slug: m.tenant.slug, role: m.role }));
  }

  /** Tenant switcher data for /v1/auth/me (adds name, industry and status). */
  async membershipDetails(userId: string): Promise<MembershipDetail[]> {
    const rows = await this.prisma.system.membership.findMany({
      where: { userId },
      include: { tenant: { select: { name: true, slug: true, industry: true, status: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((m) => ({
      tenantId: m.tenantId,
      tenantName: m.tenant.name,
      name: m.tenant.name,
      slug: m.tenant.slug,
      role: m.role,
      industry: m.tenant.industry,
      status: m.tenant.status,
    }));
  }

  private async session(user: { id: string; email: string; name: string; mustChangePassword?: boolean; isPlatformAdmin?: boolean; platformPermissions?: string[] }): Promise<SessionResponse> {
    const accessToken = await this.provider.issueToken(user);
    await this.prisma.system.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    return {
      accessToken,
      user: { id: user.id, email: user.email, name: user.name },
      memberships: await this.memberships(user.id),
      mustChangePassword: user.mustChangePassword ?? false,
      platformAdmin: user.isPlatformAdmin ?? false,
      platformPermissions: user.isPlatformAdmin ? normalizePlatformPermissions(user.platformPermissions ?? []) : [],
    };
  }

  async isPlatformAdmin(userId: string) {
    const u = await this.prisma.system.user.findUnique({ where: { id: userId }, select: { isPlatformAdmin: true } });
    return !!u?.isPlatformAdmin;
  }

  /** Current platform privileges (empty unless the user is Tanco staff). */
  async platformPermissions(userId: string): Promise<PlatformPermission[]> {
    const u = await this.prisma.system.user.findUnique({ where: { id: userId }, select: { isPlatformAdmin: true, platformPermissions: true } });
    return u?.isPlatformAdmin ? normalizePlatformPermissions(u.platformPermissions) : [];
  }

  private hashCode(challengeId: string, code: string) {
    return sha256(`${challengeId}.${code}.${env().JWT_SECRET}`);
  }
}

export function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
