'use client';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Pagination } from './Pagination';
import { Ban, CalendarPlus, Download, KeyRound, Mail, PlayCircle, Receipt, StickyNote, Tag, UserCog, UserMinus, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { downloadCsv } from './download';
import { normalizePlatformPermissions, platformAccessLevel } from '@tanco/shared';
import { apiFetch } from '@/lib/api';
import { planPrice } from '@/components/billing/PlanCard';
import { Button, EmptyState, ErrorState, Skeleton, useToast } from '@/components/ui';
import { useDT } from '@/components/dashboard/universal/i18n';

interface Person {
  id: string;
  name: string;
  email: string;
}
/** Before/after of a staff member, business, plan or promotion (only the fields shown here). */
interface Snapshot {
  name?: string;
  permissions?: string[];
  status?: string;
  code?: string;
  email?: string;
  days?: number;
  count?: number;
  businessId?: string;
  industry?: string | null;
  priceMinor?: number;
  currency?: string;
}
interface Entry {
  id: string;
  at: string;
  action: string;
  actor: Person | null;
  entity: string;
  entityId: string;
  subject: Person | null;
  before: Snapshot | null;
  after: (Snapshot & { reason?: string }) | null;
}

const ICONS: Record<string, typeof UserPlus> = { 'staff.added': UserPlus, 'staff.updated': UserCog, 'staff.removed': UserMinus, 'tenant.suspended': Ban, 'tenant.reactivated': PlayCircle, 'plan.created': Receipt, 'plan.updated': Receipt, 'plan.deleted': Receipt, 'promotion.created': Tag, 'promotion.updated': Tag, 'terms.updated': Receipt,
  'member.password_reset': KeyRound,
  'note.added': StickyNote,
  'reminders.sent': Mail,
  'subscription.extended': CalendarPlus,
  'subscription.cancel_scheduled': Ban,
  'subscription.resumed': PlayCircle,
};

/** Platform activity log: who changed staff access or suspended a business, newest first. Needs `activity.view`. */
export function PlatformActivity() {
  const t = useDT('platform.activity');
  const ts = useDT('platform.staff');
  const tb = useDT('platform.biz');
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const q = useQuery({
    queryKey: ['platform', 'activity', page, pageSize],
    placeholderData: keepPreviousData,
    queryFn: () => apiFetch<{ items: Entry[]; total: number }>('/v1/platform/activity', { query: { page, limit: pageSize } }),
  });
  const items = q.data?.items ?? [];
  const ti = useDT('dashboard.industries');
  const money = (s: Snapshot | null) => planPrice(s?.priceMinor ?? 0, s?.currency ?? 'USD');
  const level = (perms?: string[]) => ts(`levels.${platformAccessLevel(normalizePlatformPermissions(perms ?? []))}.name`);

  const sentence = (e: Entry) => {
    const actor = e.actor?.name ?? t('someone');
    const subject = e.subject?.name ?? e.before?.name ?? e.after?.name ?? t('someone');
    switch (e.action) {
      case 'staff.added':
        return t('added', { actor, subject, level: level(e.after?.permissions) });
      case 'staff.updated':
        return t('updated', { actor, subject, from: level(e.before?.permissions), to: level(e.after?.permissions) });
      case 'staff.removed':
        return t('removed', { actor, subject });
      case 'tenant.suspended':
        return t('suspended', { actor, business: e.after?.name ?? e.entityId });
      case 'tenant.reactivated':
        return t('reactivated', { actor, business: e.after?.name ?? e.entityId });
      case 'plan.created':
        return t('planCreated', { actor, plan: e.after?.name ?? '', price: money(e.after), type: e.after?.industry ? ti(`${e.after.industry}.name`) : t('allTypes') });
      case 'plan.updated':
        return e.before?.priceMinor !== e.after?.priceMinor
          ? t('planPrice', { actor, plan: e.after?.name ?? '', from: money(e.before), to: money(e.after) })
          : t('planUpdated', { actor, plan: e.after?.name ?? '' });
      case 'plan.deleted':
        return t('planDeleted', { actor, plan: e.before?.name ?? '' });
      case 'promotion.created':
        return t('promoCreated', { actor, code: e.after?.code ?? '' });
      case 'member.password_reset':
        return t('passwordReset', { actor, email: e.after?.email ?? '', business: e.after?.name ?? '' });
      case 'note.added':
        return t('noteAdded', { actor, business: e.after?.name ?? '' });
      case 'reminders.sent':
        return t('remindersSent', { actor, count: e.after?.count ?? 0 });
      case 'subscription.extended':
        return t('planExtended', { actor, days: e.after?.days ?? 0, business: e.after?.name ?? '' });
      case 'subscription.cancel_scheduled':
        return t('planCancel', { actor, business: e.after?.name ?? '' });
      case 'subscription.resumed':
        return t('planResume', { actor, business: e.after?.name ?? '' });
      case 'terms.updated':
        return t('termsUpdated', { actor });
      case 'promotion.updated':
        return t('promoUpdated', { actor, code: e.after?.code ?? '' });
      default:
        return `${actor}: ${e.action}`;
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">{t('title')}</h1>
          <p className="mt-1 max-w-2xl text-ink-muted">{t('subtitle')}</p>
        </div>
        <Button
          variant="secondary"
          loading={exporting}
          onClick={async () => {
            setExporting(true);
            try {
              await downloadCsv('/v1/platform/exports/activity.csv', `tanco-activity-${new Date().toISOString().slice(0, 10)}.csv`);
            } catch {
              toast.show(tb('exportFailed'), 'error');
            } finally {
              setExporting(false);
            }
          }}
        >
          <Download size={16} aria-hidden="true" />
          {t('export')}
        </Button>
      </div>
      <div className="mt-6 rounded-2xl border border-line bg-surface p-2 shadow-[var(--shadow-card)]">
        {q.isPending ? (
          <Skeleton className="m-2 h-40" />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState title={t('none')} />
        ) : (
          <ol className="divide-y divide-line">
            {items.map((e) => {
              const Icon = ICONS[e.action] ?? UserCog;
              return (
                <li key={e.id} className="flex gap-3 px-3 py-3">
                  <Icon size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-ink-muted" />
                  <div className="min-w-0 flex-1">
                    <p>{sentence(e)}</p>
                    {e.after?.reason && <p className="text-sm text-ink-muted">“{e.after.reason}”</p>}
                    {e.subject?.email && <p className="text-sm text-ink-muted">{e.subject.email}</p>}
                  </div>
                  <time dateTime={e.at} className="shrink-0 text-sm text-ink-muted tabular">
                    {new Date(e.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                  </time>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      {q.data && (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={q.data.total}
          onPage={(n) => {
            setPage(n);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onPageSize={(n) => {
            setPageSize(n);
            setPage(1);
          }}
        />
      )}
    </>
  );
}
