import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Promotion, Subscription, SubscriptionPlan, Tenant } from '@prisma/client';
import { REMINDER_PLACEHOLDERS, type ReminderKind, type ReminderTemplate } from '@tanco/shared';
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

/** The standard reminder messages (plain text; {placeholders} are filled in per business). */
export const DEFAULT_REMINDERS: Record<ReminderKind, ReminderTemplate & { cta: string }> = {
  no_plan: {
    subject: 'Finish setting up {business}: choose your plan',
    body: "{business} isn't taking online bookings yet. Choose a plan and billing period, pay securely, and go live in a few minutes.",
    cta: 'Choose your plan',
  },
  renewal_upcoming: {
    subject: 'Your {plan} plan renews on {date}',
    body: "{business}'s {plan} plan renews on {date}.\n\nThe renewal is {amount} for {months}. To change plan or cancel, open Plan & billing before then.",
    cta: 'Open Plan & billing',
  },
  plan_ending: {
    subject: 'Your {plan} plan ends on {date}',
    body: "{business}'s {plan} plan was cancelled and ends on {date}. Nothing more will be charged.\n\nChanged your mind? Keep your plan in Plan & billing before then.",
    cta: 'Keep my plan',
  },
  plan_ended: {
    subject: 'Your Tanco Reserve plan for {business} has ended',
    body: "{business}'s {plan} plan ended on {date}.\n\nChoose a plan and billing period to start again.",
    cta: 'Choose a plan',
  },
};

/** Fill {placeholders} (only the ones this reminder knows). */
export function fillReminder(kind: ReminderKind, text: string, values: Record<string, string>) {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (REMINDER_PLACEHOLDERS[kind].includes(k) ? (values[k] ?? '') : m));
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

  /**
   * What would be sent to these businesses, grouped by reminder: the standard message (editable), the placeholders it
   * can use, an example filled in for the first business, and which businesses would be skipped.
   */
  async preview(tenantIds: readonly string[], now = new Date()) {
    const db = this.prisma.system;
    const businesses = await db.tenant.findMany({
      where: { id: { in: [...new Set(tenantIds)] } },
      select: { id: true, name: true, status: true, subscription: { include: { plan: true, promotion: true } } },
    });
    const groups = new Map<ReminderKind, Business[]>();
    const skipped: { id: string; name: string | null; reason: string }[] = [];
    for (const id of new Set(tenantIds)) {
      const b = businesses.find((x) => x.id === id);
      const kind = b ? reminderKindFor(b, now) : null;
      if (!b || !kind) skipped.push({ id, name: b?.name ?? null, reason: b ? REMINDER_SKIP_TEXT.nothing : REMINDER_SKIP_TEXT.unknown });
      else groups.set(kind, [...(groups.get(kind) ?? []), b]);
    }
    const recent = await db.billingReminder.findMany({
      where: { businessId: { in: [...new Set(tenantIds)] }, at: { gt: new Date(now.getTime() - QUIET_HOURS * 3_600_000) } },
      select: { businessId: true, kind: true },
    });
    return {
      groups: [...groups.entries()].map(([kind, list]) => {
        const d = DEFAULT_REMINDERS[kind];
        const values = this.values(list[0]!, now);
        return {
          kind,
          count: list.length,
          businesses: list.slice(0, 5).map((b) => ({ id: b.id, name: b.name })),
          remindedRecently: list.filter((b) => recent.some((r) => r.businessId === b.id && r.kind === kind)).length,
          placeholders: REMINDER_PLACEHOLDERS[kind],
          template: { subject: d.subject, body: d.body },
          example: { business: list[0]!.name, subject: fillReminder(kind, d.subject, values), body: fillReminder(kind, d.body, values), cta: d.cta, values },
        };
      }),
      skipped,
    };
  }

  async send(tenantIds: readonly string[], actorId: string | null, opts: { force?: boolean; now?: Date; templates?: Partial<Record<ReminderKind, ReminderTemplate>> } = {}) {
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
      const n = await this.deliver(b, kind, actorId, now, opts.templates?.[kind]);
      if (n === 0) skipped.push({ id, name: b.name, reason: REMINDER_SKIP_TEXT.noOwner });
      else sent.push({ id, name: b.name, kind, recipients: n });
    }
    if (actorId && sent.length)
      await db.platformAuditLog.create({
        data: {
          actorId,
          action: 'reminders.sent',
          entity: 'Tenant',
          entityId: sent.length === 1 ? sent[0]!.id : 'many',
          after: {
            count: sent.length,
            names: sent.slice(0, 20).map((s) => s.name),
            kinds: [...new Set(sent.map((s) => s.kind))],
            // Edited messages are kept with the action, so it's clear what owners were told.
            edited: Object.fromEntries(Object.entries(opts.templates ?? {}).filter(([k]) => sent.some((s) => s.kind === k))),
          },
        },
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
  private async deliver(b: Business, kind: ReminderKind, actorId: string | null, now: Date, custom?: ReminderTemplate) {
    const db = this.prisma.system;
    const owners = await db.membership.findMany({ where: { tenantId: b.id, role: 'OWNER' }, include: { user: { select: { email: true, name: true } } } });
    if (!owners.length) return 0;
    const d = DEFAULT_REMINDERS[kind];
    const values = this.values(b, now);
    const subject = fillReminder(kind, custom?.subject ?? d.subject, values).slice(0, 200);
    const body = fillReminder(kind, custom?.body ?? d.body, values);
    const url = this.link(b, kind);
    // Staff-written text is plain text: escaped for the HTML part; paragraphs on blank lines, line breaks kept.
    const html = body
      .split(/\n{2,}/)
      .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
      .join('');
    for (const o of owners) {
      await this.email.send({
        tenantId: b.id,
        to: o.user.email,
        subject,
        text: `Hi ${o.user.name},\n\n${body}\n\n${d.cta}: ${url}\n\nNo booking fees, no per-guest fees: your plan price is the whole bill.\n— Tanco Reserve`,
        html:
          `<p>Hi ${escapeHtml(o.user.name)},</p>${html}` +
          `<p><a href="${url}">${escapeHtml(d.cta)}</a></p><p style="color:#6b625b">No booking fees, no per-guest fees: your plan price is the whole bill.</p>`,
        tags: { type: `billing.reminder.${kind}` },
      });
    }
    await db.billingReminder.create({ data: { businessId: b.id, kind, actorId, recipients: owners.length, periodEnd: b.subscription?.currentPeriodEnd ?? null, at: now } });
    return owners.length;
  }

  /** Values for the {placeholders}. */
  private values(b: Business, now: Date): Record<string, string> {
    const s = b.subscription;
    const day = (d: Date) => d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
    const v: Record<string, string> = { business: b.name };
    if (s) {
      v.plan = s.plan.name;
      v.date = day(s.currentPeriodEnd);
      if (s.status !== 'CANCELED' && s.currentPeriodEnd > now) {
        const q = nextBill(s);
        v.amount = formatMoney(q.totalMinor, s.currency);
        v.months = `${q.months} ${q.months === 1 ? 'month' : 'months'}`;
      }
    }
    return v;
  }

  /** Where the button goes: always our own pages (never a link from the message text). */
  private link(b: Business, kind: ReminderKind) {
    const web = env().WEB_ORIGIN.replace(/\/+$/, '');
    return kind === 'no_plan' && b.status !== 'LIVE' ? `${web}/dashboard/setup` : `${web}/dashboard/settings/billing`;
  }
}
