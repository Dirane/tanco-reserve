import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import {
  normalizePlatformPermissions,
  platformAccessLevel,
  type PlatformStaffCreateInput,
  type PlatformStaffUpdateInput,
} from '@tanco/shared';
import { PrismaService } from '../db/prisma.service';
import { Errors } from '../common/errors';
import { randomToken } from '../common/crypto';
import { env } from '../config/env';
import { EMAIL_SENDER, type EmailSender } from '../integrations/ports';
import { BCRYPT_ROUNDS, escapeHtml } from '../auth/auth.service';

type Db = Prisma.TransactionClient;
const STAFF_SELECT = { id: true, email: true, name: true, mfaEnabled: true, mustChangePassword: true, platformPermissions: true, createdAt: true } as const;
type StaffRow = Prisma.UserGetPayload<{ select: typeof STAFF_SELECT }>;

function view(u: StaffRow, me: string) {
  const permissions = normalizePlatformPermissions(u.platformPermissions);
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    permissions,
    level: platformAccessLevel(permissions),
    mfaEnabled: u.mfaEnabled,
    pendingFirstSignIn: u.mustChangePassword,
    isYou: u.id === me,
    createdAt: u.createdAt.toISOString(),
  };
}

/**
 * Tanco staff accounts (platform console users) and the platform activity log.
 * Rules: staff always have two-step sign-in; nobody changes or removes their own access (no self-lockout and no
 * self-promotion); at least one staff member keeps "staff.manage". Every change is written to PlatformAuditLog.
 */
@Injectable()
export class PlatformStaffService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
  ) {}

  async list(me: string) {
    const rows = await this.prisma.system.user.findMany({ where: { isPlatformAdmin: true }, select: STAFF_SELECT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    return { items: rows.map((r) => view(r, me)) };
  }

  async create(actor: { id: string; name: string }, input: PlatformStaffCreateInput) {
    const tempPassword = randomToken(12);
    const hash = await bcrypt.hash(tempPassword, BCRYPT_ROUNDS);
    const { row, isNew } = await this.prisma.system.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({ where: { email: input.email } });
      if (existing?.isPlatformAdmin) throw Errors.policy('This person already has platform access');
      const data = { isPlatformAdmin: true, platformPermissions: input.permissions, mfaEnabled: true };
      const row = existing
        ? await tx.user.update({ where: { id: existing.id }, data, select: STAFF_SELECT })
        : await tx.user.create({ data: { ...data, email: input.email, name: input.name, passwordHash: hash, mustChangePassword: true }, select: STAFF_SELECT });
      await this.log(tx, actor.id, 'staff.added', row.id, undefined, { email: row.email, name: row.name, permissions: input.permissions });
      return { row, isNew: !existing };
    });

    const url = `${env().WEB_ORIGIN.replace(/\/+$/, '')}/login?next=%2Fplatform`;
    const levelNote = `Access: ${input.permissions.join(', ')}.`;
    await this.email.send({
      tenantId: null,
      to: row.email,
      subject: 'You have been given access to the Tanco platform console',
      text:
        `Hi ${row.name},\n\n${actor.name} gave you access to the Tanco Reserve platform console. ${levelNote}\nSign in: ${url}\nEmail: ${row.email}\n` +
        (isNew ? `Temporary password: ${tempPassword}\nYou will choose your own password when you sign in. A 6-digit code is emailed at each sign-in.\n` : 'Sign in with your existing password. A 6-digit code is emailed at each sign-in.\n'),
      html:
        `<p>Hi ${escapeHtml(row.name)},</p><p>${escapeHtml(actor.name)} gave you access to the Tanco Reserve platform console.</p><p>${escapeHtml(levelNote)}</p>` +
        `<p><a href="${url}">Sign in</a> with <strong>${escapeHtml(row.email)}</strong>.</p>` +
        (isNew
          ? `<p>Temporary password: <code>${tempPassword}</code><br>You will choose your own password when you sign in. A 6-digit code is emailed at each sign-in.</p>`
          : '<p>Use your existing password. A 6-digit code is emailed at each sign-in.</p>'),
      tags: { type: 'platform.staff_added' },
    });
    return view(row, actor.id);
  }

  async update(actorId: string, id: string, input: PlatformStaffUpdateInput) {
    if (id === actorId && input.permissions) throw Errors.policy('You can’t change your own access. Ask another admin.', { field: 'permissions' });
    return this.prisma.system.$transaction(async (tx) => {
      const before = await this.staffOrThrow(tx, id);
      const permissions = input.permissions ?? normalizePlatformPermissions(before.platformPermissions);
      if (input.permissions && !permissions.includes('staff.manage') && before.platformPermissions.includes('staff.manage')) await this.assertAnotherManager(tx, id);
      const row = await tx.user.update({ where: { id }, data: { ...(input.name ? { name: input.name } : {}), platformPermissions: permissions }, select: STAFF_SELECT });
      await this.log(tx, actorId, 'staff.updated', id, { name: before.name, permissions: before.platformPermissions }, { name: row.name, permissions });
      return view(row, actorId);
    });
  }

  async remove(actorId: string, id: string) {
    if (id === actorId) throw Errors.policy('You can’t remove your own platform access. Ask another admin.');
    await this.prisma.system.$transaction(async (tx) => {
      const before = await this.staffOrThrow(tx, id);
      if (before.platformPermissions.includes('staff.manage')) await this.assertAnotherManager(tx, id);
      // Revoke platform access only: the person keeps any business memberships and their sign-in.
      await tx.user.update({ where: { id }, data: { isPlatformAdmin: false, platformPermissions: [] } });
      await this.log(tx, actorId, 'staff.removed', id, { email: before.email, name: before.name, permissions: before.platformPermissions }, undefined);
    });
  }

  async activity(q: { cursor?: string; limit: number; page?: number }) {
    let after: { at: Date; id: string } | undefined;
    if (q.cursor) {
      try {
        const c = JSON.parse(Buffer.from(q.cursor, 'base64url').toString('utf8')) as { a: string; i: string };
        after = { at: new Date(c.a), id: String(c.i) };
        if (Number.isNaN(after.at.getTime())) throw new Error('bad');
      } catch {
        throw Errors.validation([{ path: 'cursor', message: 'Invalid cursor' }]);
      }
    }
    const db = this.prisma.system;
    const paged = q.page !== undefined;
    const [rows, total] = await Promise.all([
      db.platformAuditLog.findMany({
        where: after && !paged ? { OR: [{ at: { lt: after.at } }, { at: after.at, id: { lt: after.id } }] } : {},
        orderBy: [{ at: 'desc' }, { id: 'desc' }],
        ...(paged ? { skip: (q.page! - 1) * q.limit, take: q.limit } : { take: q.limit + 1 }),
      }),
      paged ? db.platformAuditLog.count() : Promise.resolve(null),
    ]);
    const page = rows.slice(0, q.limit);
    const people = await db.user.findMany({ where: { id: { in: [...new Set(page.flatMap((r) => [r.actorId, ...(r.entity === 'User' ? [r.entityId] : [])]))] } }, select: { id: true, name: true, email: true } });
    const who = (id: string) => people.find((p) => p.id === id) ?? null;
    const last = page[page.length - 1];
    return {
      items: page.map((r) => ({
        id: r.id,
        at: r.at.toISOString(),
        action: r.action,
        actor: who(r.actorId),
        entity: r.entity,
        entityId: r.entityId,
        subject: r.entity === 'User' ? who(r.entityId) : null,
        before: r.before,
        after: r.after,
      })),
      nextCursor: !paged && rows.length > q.limit && last ? Buffer.from(JSON.stringify({ a: last.at.toISOString(), i: last.id })).toString('base64url') : null,
      ...(paged ? { page: q.page!, pageSize: q.limit, total: total! } : {}),
    };
  }

  private async staffOrThrow(tx: Db, id: string) {
    const u = await tx.user.findUnique({ where: { id } });
    if (!u?.isPlatformAdmin) throw Errors.notFound('Staff member');
    return u;
  }

  /** Locks every staff manager row so two admins can't remove each other at the same moment. */
  private async assertAnotherManager(tx: Db, leaving: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "User" WHERE "isPlatformAdmin" AND 'staff.manage' = ANY("platformPermissions") FOR UPDATE`;
    if (!rows.some((r) => r.id !== leaving)) throw Errors.policy('At least one staff member must keep the "Manage staff" privilege');
  }

  private log(tx: Db, actorId: string, action: string, entityId: string, before: object | undefined, after: object | undefined) {
    return tx.platformAuditLog.create({
      data: { actorId, action, entity: 'User', entityId, before: (before ?? Prisma.JsonNull) as Prisma.InputJsonValue, after: (after ?? Prisma.JsonNull) as Prisma.InputJsonValue },
    });
  }
}

