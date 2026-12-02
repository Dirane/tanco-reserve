import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Promotion, Subscription, SubscriptionPlan, Tenant } from '@prisma/client';
import type { ReminderKind } from '@tanco/shared';
import { PrismaService } from '../db/prisma.service';
import { env } from '../config/env';
import { EMAIL_SENDER, type EmailSender } from '../integrations/ports';
import { escapeHtml } from '../auth/auth.service';
import { formatMoney } from '../notifications/templates';
import { nextBill } from '../billing/billing.service';

const DAY = 86_400_000;
/** The same reminder is not sent to a business twice within this window (unless forced). */
const QUIET_HOURS = 24;
/** Automatic notices: renewals and ending plans this many days ahead; a business without a plan after this many days. */
export const AUTO_NOTICE_DAYS = 7;
export const AUTO_NO_PLAN_AFTER_DAYS = 3;

type Sub = Subscription & { plan: SubscriptionPlan; promotion: Promotion | null };
type Business = Pick<Tenant, 'id' | 'name' | 'status'> & { subscription: Sub | null };

/** Which payment reminder fits a business right now (null: nothing to remind about). */
export function reminderKindFor(b: Business, now = new Date()): ReminderKind | null {
  const s = b.subscription;
  if (!s) return 'no_plan';
  if (s.status === 'CANCELED' || s.currentPeriodEnd <= now) return 'plan_ended';
  if (s.cancelAtPeriodEnd) return 'plan_ending';
  if (s.currentPeriodEnd.getTime() - now.getTime() <= 30 * DAY) return 'renewal_upcoming';
  return null;
}

export const REMINDER_SKIP_TEXT = {
  nothing: 'Nothing to remind about (the plan is paid and not due within 30 days)',
  recent: 'The same reminder was sent in the last 24 hours',
  noOwner: 'The business has no owner to email',
  unknown: 'Business not found',
} as const;

/**
 * Payment reminders to a business's owners: finish paying to go live, a renewal coming up, a plan ending or ended.
 * Sent by Tanco staff (one business or many) or automatically by the worker. Every send is recorded (BillingReminder),
 * so the console shows when a business was last reminded and nobody is emailed twice in a day by accident.
 */
@Injectable()
export class RemindersService {
  private readonly log = new Logger('Reminders');

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
  ) {}

  async send(tenantIds: readonly string[], actorId: string | null, opts: { force?: boolean; now?: Date } = {}) {
    const now = opts.now ?? new Date();
    const db = this.prisma.system;
    const businesses = await db.tenant.findMany({
      where: { id: { in: [...new Set(tenantIds)] } },
      select: { id: true, name: true, status: true, subscription: { include: { plan: true, promotion: true } } },
    });
    const sent: { id: string; name: string; kind: ReminderKind; recipients: number }[] = [];
    const skipped: { id: string; name: string | null; reason: string }[] = [];
    for (const id of new Set(tenantIds)) {
      const b = businesses.find((x) => x.id === id);
      if (!b) {
        skipped.push({ id, name: null, reason: REMINDER_SKIP_TEXT.unknown });
        continue;
      }
      const kind = reminderKindFor(b, now);
      if (!kind) {
        skipped.push({ id, name: b.name, reason: REMINDER_SKIP_TEXT.nothing });
        continue;
      }
      if (!opts.force) {
        const recent = await db.billingReminder.findFirst({ where: { businessId: id, kind, at: { gt: new Date(now.getTime() - QUIET_HOURS * 3_600_000) } } });
        if (recent) {
          skipped.push({ id, name: b.name, reason: REMINDER_SKIP_TEXT.recent });
          continue;
        }
      }
      const n = await this.deliver(b, kind, actorId, now);
      if (n === 0) skipped.push({ id, name: b.name, reason: REMINDER_SKIP_TEXT.noOwner });
      else sent.push({ id, name: b.name, kind, recipients: n });
    }
    if (actorId && sent.length)
      await db.platformAuditLog.create({
        data: { actorId, action: 'reminders.sent', entity: 'Tenant', entityId: sent.length === 1 ? sent[0]!.id : 'many', after: { count: sent.length, names: sent.slice(0, 20).map((s) => s.name), kinds: [...new Set(sent.map((s) => s.kind))] } },
      });
    return { sent, skipped };
  }

  /**
   * Automatic reminders (daily job): renewal and plan-ending notices 7 days ahead (once per period), and one nudge to
   * businesses that signed up 3+ days ago and never paid for a plan.
   */
  async sendDue(now = new Date()): Promise<number> {
    const db = this.prisma.system;
    const soon = new Date(now.getTime() + AUTO_NOTICE_DAYS * DAY);
    const due = await db.tenant.findMany({
      where: {
        status: { not: 'SUSPENDED' },
        OR: [
          { subscription: { is: { status: { in: ['ACTIVE', 'TRIALING'] }, currentPeriodEnd: { gt: now, lte: soon } } } },
          { subscription: { is: null }, createdAt: { lte: new Date(now.getTime() - AUTO_NO_PLAN_AFTER_DAYS * DAY) } },
        ],
      },
      select: { id: true, name: true, status: true, subscription: { include: { plan: true, promotion: true } } },
      take: 500,
    });
    let count = 0;
    for (const b of due) {
      const kind = reminderKindFor(b, now);
      if (!kind || kind === 'plan_ended') continue;
      const periodEnd = b.subscription?.currentPeriodEnd ?? null;
      // Once per period (no_plan: once ever).
      const done = await db.billingReminder.findFirst({ where: { businessId: b.id, kind, actorId: null, ...(periodEnd ? { periodEnd } : {}) } });
      if (done) continue;
      try {
        if ((await this.deliver(b, kind, null, now)) > 0) count++;
      } catch (e) {
        this.log.error(`reminder for ${b.id} failed: ${String((e as Error)?.message ?? e)}`);
      }
    }
    return count;
  }

  /** Email every owner; record the reminder. Returns how many owners were emailed. */
  private async deliver(b: Business, kind: ReminderKind, actorId: string | null, now: Date) {
    const db = this.prisma.system;
    const owners = await db.membership.findMany({ where: { tenantId: b.id, role: 'OWNER' }, include: { user: { select: { email: true, name: true } } } });
    if (!owners.length) return 0;
    const msg = this.message(b, kind, now);
    for (const o of owners) {
      await this.email.send({
        tenantId: b.id,
        to: o.user.email,
        subject: msg.subject,
        text: `Hi ${o.user.name},\n\n${msg.lines.join('\n\n')}\n\n${msg.cta}: ${msg.url}\n\nNo booking fees, no per-guest fees: your plan price is the whole bill.\n— Tanco Reserve`,
        html:
          `<p>Hi ${escapeHtml(o.user.name)},</p>` +
          msg.lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('') +
          `<p><a href="${msg.url}">${escapeHtml(msg.cta)}</a></p><p style="color:#6b625b">No booking fees, no per-guest fees: your plan price is the whole bill.</p>`,
        tags: { type: `billing.reminder.${kind}` },
      });
    }
    await db.billingReminder.create({ data: { businessId: b.id, kind, actorId, recipients: owners.length, periodEnd: b.subscription?.currentPeriodEnd ?? null, at: now } });
    return owners.length;
  }

  private message(b: Business, kind: ReminderKind, now: Date) {
    const web = env().WEB_ORIGIN.replace(/\/+$/, '');
    const billing = `${web}/dashboard/settings/billing`;
    const s = b.subscription;
    const day = (d: Date) => d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
    switch (kind) {
      case 'no_plan':
        return {
          subject: `Finish setting up ${b.name}: choose your plan`,
          lines: [`${b.name} isn't taking online bookings yet. Choose a plan and billing period, pay securely, and go live in a few minutes.`],
          cta: 'Choose your plan',
          url: b.status === 'LIVE' ? billing : `${web}/dashboard/setup`,
        };
      case 'renewal_upcoming': {
        const q = nextBill(s!);
        const left = Math.max(1, Math.ceil((s!.currentPeriodEnd.getTime() - now.getTime()) / DAY));
        return {
          subject: `Your ${s!.plan.name} plan renews on ${day(s!.currentPeriodEnd)}`,
          lines: [
            `${b.name}'s ${s!.plan.name} plan renews in ${left} ${left === 1 ? 'day' : 'days'}, on ${day(s!.currentPeriodEnd)}.`,
            `The renewal is ${formatMoney(q.totalMinor, s!.currency)} for ${q.months} ${q.months === 1 ? 'month' : 'months'}. To change plan or cancel, open Plan & billing before then.`,
          ],
          cta: 'Open Plan & billing',
          url: billing,
        };
      }
      case 'plan_ending':
        return {
          subject: `Your ${s!.plan.name} plan ends on ${day(s!.currentPeriodEnd)}`,
          lines: [`${b.name}'s ${s!.plan.name} plan was cancelled and ends on ${day(s!.currentPeriodEnd)}. Nothing more will be charged.`, 'Changed your mind? Keep your plan in Plan & billing before then.'],
          cta: 'Keep my plan',
          url: billing,
        };
      case 'plan_ended':
        return {
          subject: `Your Tanco Reserve plan for ${b.name} has ended`,
          lines: [`${b.name}'s ${s?.plan.name ?? ''} plan ended on ${day(s!.currentPeriodEnd)}.`.replace('  ', ' '), 'Choose a plan and billing period to start again.'],
          cta: 'Choose a plan',
          url: billing,
        };
    }
  }
}
