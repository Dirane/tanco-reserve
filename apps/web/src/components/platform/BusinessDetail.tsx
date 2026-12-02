'use client';
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban, CalendarPlus, ExternalLink, KeyRound, Lock, Mail, PlayCircle, ShieldCheck } from 'lucide-react';
import { apiFetch, isApiError } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { Alert, Badge, Button, Card, CardBody, CardHeader, Dialog, EmptyState, ErrorState, Input, Skeleton, Textarea, cn, useToast } from '@/components/ui';
import { useDT } from '@/components/dashboard/universal/i18n';
import { RemindersDialog } from './RemindersDialog';
import { STATUS_TONE } from './BusinessesList';
import { shortDate } from './PlatformOverview';
import { usePlatformPerms } from './PlatformShell';

interface Member {
  userId: string;
  name: string;
  email: string;
  role: 'OWNER' | 'MANAGER' | 'HOST';
  mfaEnabled: boolean;
  pendingPasswordChange: boolean;
  lastLoginAt: string | null;
  locked: boolean;
  canResetPassword: boolean;
}
interface Detail {
  id: string;
  name: string;
  slug: string;
  industry: string;
  status: 'DRAFT' | 'LIVE' | 'SUSPENDED';
  email: string | null;
  phone: string | null;
  address: string | null;
  timeZone: string;
  createdAt: string;
  suspendedAt: string | null;
  suspendedReason: string | null;
  counts: { members: number; services: number; resources: number; bookingsLast30Days: number };
  team: Member[];
  subscription: {
    plan: { id: string; name: string };
    status: 'ACTIVE' | 'TRIALING' | 'CANCELED';
    priceMinor: number;
    currency: string;
    termMonths: number;
    termDiscountPercent: number;
    nextBillMinor: number;
    promotion: { code: string } | null;
    currentPeriodStart: string;
    currentPeriodEnd: string;
    cancelAtPeriodEnd: boolean;
    canceledAt: string | null;
  } | null;
  invoices: { id: string; planName: string; periodStart: string; periodEnd: string; amountMinor: number; discountMinor: number; totalMinor: number; currency: string; promotionCode: string | null; paidAt: string | null }[];
  notes: { id: string; body: string; at: string; author: string | null }[];
  reminders: { id: string; kind: string; at: string; recipients: number; by: string | null; automatic: boolean }[];
  platformActions: { action: string; at: string; actor: string | null; after: { reason?: string; days?: number; email?: string } | null }[];
}

const TABS = ['summary', 'billing', 'team', 'notes', 'history'] as const;
type Tab = (typeof TABS)[number];
const BOOKING_URL = process.env.NEXT_PUBLIC_BOOKING_URL ?? '';
const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

type Action = 'suspend' | 'reactivate' | 'extend' | 'cancel' | 'resume' | 'remind' | { reset: Member };

/** One business, for Tanco staff: status, plan and bills, team (password resets), notes, reminders and history. */
export function BusinessDetail({ id }: { id: string }) {
  const t = useDT('platform.detail');
  const tp = useDT('platform');
  const ti = useDT('dashboard.industries');
  const tov = useDT('platform.ov');
  const perms = usePlatformPerms();
  const [tab, setTab] = useState<Tab>('summary');
  const [action, setAction] = useState<Action | null>(null);
  const q = useQuery({ queryKey: ['platform', 'tenant', id], queryFn: () => apiFetch<Detail>(`/v1/platform/tenants/${encodeURIComponent(id)}`) });

  if (q.isPending) return <Skeleton className="h-96" aria-label={t('loading')} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const s = d.subscription;
  const running = s && s.status !== 'CANCELED' ? s : null;
  const can = (p: string) => perms.includes(p as never);

  return (
    <>
      <Link href="/platform/businesses" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink">
        <ArrowLeft size={16} aria-hidden="true" />
        {t('back')}
      </Link>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-3xl font-semibold tracking-tight">{d.name}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-ink-muted">
            <Badge tone={STATUS_TONE[d.status]} dot>{tp(`statuses.${d.status}`)}</Badge>
            <span>{ti(`${d.industry}.name`)}</span>
            <span aria-hidden="true">·</span>
            <span>/{d.slug}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {d.status === 'LIVE' && (
            <a href={`${BOOKING_URL}/${d.slug}`} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-line-strong bg-surface px-4 text-sm font-medium hover:border-ink-subtle">
              {tp('openBookingPage')}
              <ExternalLink size={14} aria-hidden="true" />
            </a>
          )}
          {can('billing.manage') && (
            <Button variant="secondary" onClick={() => setAction('remind')}>
              <Mail size={16} aria-hidden="true" />
              {t('sendReminder')}
            </Button>
          )}
          {can('tenants.suspend') &&
            (d.status === 'SUSPENDED' ? (
              <Button variant="secondary" onClick={() => setAction('reactivate')}>
                <PlayCircle size={16} aria-hidden="true" />
                {tp('reactivate')}
              </Button>
            ) : (
              <Button variant="ghost" className="text-danger" onClick={() => setAction('suspend')}>
                <Ban size={16} aria-hidden="true" />
                {tp('suspend')}
              </Button>
            ))}
        </div>
      </div>

      {d.status === 'SUSPENDED' && (
        <Alert tone="danger" className="mt-4" title={tp('suspendedSince', { date: d.suspendedAt ? shortDate(d.suspendedAt) : '' })}>
          {d.suspendedReason}
        </Alert>
      )}

      <div role="tablist" aria-label={t('tabsLabel')} className="mt-6 flex gap-1 overflow-x-auto border-b border-line">
        {TABS.map((x) => (
          <button
            key={x}
            id={`tab-${x}`}
            role="tab"
            type="button"
            aria-selected={tab === x}
            aria-controls={`panel-${x}`}
            onClick={() => setTab(x)}
            className={cn('-mb-px min-h-11 whitespace-nowrap border-b-2 px-4 text-sm font-medium', tab === x ? 'border-brand text-ink' : 'border-transparent text-ink-muted hover:text-ink')}
          >
            {t(`tabs.${x}`)}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="mt-6">
        {tab === 'summary' && (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <Card>
              <CardBody>
                <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
                  <dt className="text-ink-muted">{t('contact')}</dt>
                  <dd>{[d.email, d.phone].filter(Boolean).join(' · ') || '—'}</dd>
                  <dt className="text-ink-muted">{t('address')}</dt>
                  <dd>{d.address || '—'}</dd>
                  <dt className="text-ink-muted">{t('timeZone')}</dt>
                  <dd>{d.timeZone}</dd>
                  <dt className="text-ink-muted">{t('created')}</dt>
                  <dd>{shortDate(d.createdAt)}</dd>
                  <dt className="text-ink-muted">{t('plan')}</dt>
                  <dd>{s ? `${s.plan.name} · ${s.status === 'CANCELED' ? t('kinds.plan_ended') : shortDate(s.currentPeriodEnd)}` : t('noPlanTitle')}</dd>
                </dl>
              </CardBody>
            </Card>
            <dl className="grid grid-cols-2 gap-3">
              {(['members', 'services', 'resources', 'bookings'] as const).map((k) => (
                <div key={k} className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
                  <dt className="text-sm text-ink-muted">{t(`counts.${k}`)}</dt>
                  <dd className="mt-1 text-2xl font-semibold tabular">{k === 'bookings' ? d.counts.bookingsLast30Days : d.counts[k]}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        {tab === 'billing' && (
          <div className="flex flex-col gap-6">
            {!s ? (
              <Alert tone="warning" title={t('noPlanTitle')}>
                {t('noPlanBody')}
              </Alert>
            ) : (
              <Card>
                <CardHeader
                  title={s.plan.name}
                  action={<Badge tone={s.status === 'CANCELED' ? 'neutral' : s.cancelAtPeriodEnd ? 'warning' : 'success'}>{s.status === 'CANCELED' ? t('kinds.plan_ended') : s.cancelAtPeriodEnd ? t('endsAtPeriodEnd') : tov(`planStatus.${s.status}`)}</Badge>}
                />
                <CardBody className="flex flex-col gap-4">
                  <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
                    <dt className="text-ink-muted">{t('price')}</dt>
                    <dd className="tabular">{t('perMonth', { amount: formatMoney(s.priceMinor, s.currency) })}</dd>
                    <dt className="text-ink-muted">{t('period')}</dt>
                    <dd>
                      {t('periodValue', { count: s.termMonths })}
                      {s.termDiscountPercent > 0 && ` (−${s.termDiscountPercent}%)`}
                    </dd>
                    <dt className="text-ink-muted">{t('periodEnd')}</dt>
                    <dd>{shortDate(s.currentPeriodEnd)}</dd>
                    {running && !s.cancelAtPeriodEnd && (
                      <>
                        <dt className="text-ink-muted">{t('nextBill')}</dt>
                        <dd className="tabular">{formatMoney(s.nextBillMinor, s.currency)}</dd>
                      </>
                    )}
                    {s.promotion && (
                      <>
                        <dt className="text-ink-muted">{t('promo')}</dt>
                        <dd className="font-mono">{s.promotion.code}</dd>
                      </>
                    )}
                  </dl>
                  {running && can('billing.manage') && (
                    <div className="flex flex-wrap gap-2 border-t border-line pt-4">
                      <Button variant="secondary" size="sm" className="min-h-11" onClick={() => setAction('extend')}>
                        <CalendarPlus size={16} aria-hidden="true" />
                        {t('extend')}
                      </Button>
                      {s.cancelAtPeriodEnd ? (
                        <Button variant="secondary" size="sm" className="min-h-11" onClick={() => setAction('resume')}>
                          {t('resumePlan')}
                        </Button>
                      ) : (
                        <Button variant="ghost" size="sm" className="min-h-11 text-danger" onClick={() => setAction('cancel')}>
                          {t('cancelPlan')}
                        </Button>
                      )}
                    </div>
                  )}
                </CardBody>
              </Card>
            )}
            <Card>
              <CardHeader title={t('bills')} />
              {d.invoices.length === 0 ? (
                <EmptyState title={t('noBills')} />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[600px] text-left text-sm">
                    <caption className="sr-only">{t('billsCaption')}</caption>
                    <thead className="border-b border-line text-xs uppercase tracking-wide text-ink-subtle">
                      <tr>
                        <th scope="col" className="px-4 py-3 font-semibold">{t('paid')}</th>
                        <th scope="col" className="px-4 py-3 font-semibold">{t('plan')}</th>
                        <th scope="col" className="px-4 py-3 font-semibold">{t('period')}</th>
                        <th scope="col" className="px-4 py-3 text-right font-semibold">{t('total')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {d.invoices.map((i) => (
                        <tr key={i.id}>
                          <td className="whitespace-nowrap px-4 py-3">{i.paidAt ? shortDate(i.paidAt) : '—'}</td>
                          <td className="px-4 py-3">
                            {i.planName}
                            {i.promotionCode && <span className="ml-2 font-mono text-xs text-success">{i.promotionCode}</span>}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-ink-muted">
                            {shortDate(i.periodStart)} – {shortDate(i.periodEnd)}
                          </td>
                          <td className="px-4 py-3 text-right tabular font-semibold">{formatMoney(i.totalMinor, i.currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        )}

        {tab === 'team' && (
          <Card>
            <CardHeader title={t('team')} />
            <ul className="divide-y divide-line">
              {d.team.map((m) => (
                <li key={m.userId} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{m.name}</span>
                    <span className="block text-sm text-ink-muted">{m.email}</span>
                    <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-muted">
                      <span>
                        {t('lastSignIn')}: {m.lastLoginAt ? when(m.lastLoginAt) : t('never')}
                      </span>
                      {m.mfaEnabled && (
                        <span className="inline-flex items-center gap-1 text-success">
                          <ShieldCheck size={13} aria-hidden="true" />
                          {t('mfaOn')}
                        </span>
                      )}
                      {m.pendingPasswordChange && <span className="text-warning">{t('pendingChange')}</span>}
                      {m.locked && (
                        <span className="inline-flex items-center gap-1 text-danger">
                          <Lock size={13} aria-hidden="true" />
                          {t('locked')}
                        </span>
                      )}
                    </span>
                  </span>
                  <Badge>{tp(`roles.${m.role}`)}</Badge>
                  {m.canResetPassword && can('tenants.support') && (
                    <Button variant="secondary" size="sm" className="min-h-11" onClick={() => setAction({ reset: m })}>
                      <KeyRound size={16} aria-hidden="true" />
                      {t('resetPassword')}
                      <span className="sr-only"> ({m.name})</span>
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        )}

        {tab === 'notes' && <Notes id={d.id} notes={d.notes} canWrite={can('tenants.support')} />}

        {tab === 'history' && (
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title={t('reminders')} />
              <CardBody>
                {d.reminders.length === 0 ? (
                  <p className="text-sm text-ink-muted">{t('noReminders')}</p>
                ) : (
                  <ul className="flex flex-col gap-2 text-sm">
                    {d.reminders.map((r) => (
                      <li key={r.id} className="rounded-xl bg-surface-muted px-3 py-2">
                        <span className="font-medium">{t(`kinds.${r.kind}`)}</span>
                        <span className="block text-ink-muted">
                          {when(r.at)} · {t('reminderBy', { by: r.automatic ? t('automatic') : (r.by ?? '—'), count: r.recipients })}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardBody>
            </Card>
            <Card>
              <CardHeader title={t('history')} />
              <CardBody>
                {d.platformActions.length === 0 ? (
                  <p className="text-sm text-ink-muted">{t('noHistory')}</p>
                ) : (
                  <ul className="flex flex-col gap-2 text-sm">
                    {d.platformActions.map((a) => (
                      <li key={`${a.action}-${a.at}`} className="rounded-xl bg-surface-muted px-3 py-2">
                        <span className="font-medium">{t.has(`actionsLog.${a.action.replace(/^platform\./, '')}`) ? t(`actionsLog.${a.action.replace(/^platform\./, '')}`) : a.action}</span>
                        {a.after?.days ? ` (+${a.after.days})` : ''}
                        {a.after?.email ? ` · ${a.after.email}` : ''}
                        <span className="block text-ink-muted">
                          {when(a.at)}
                          {a.actor && ` · ${t('by', { name: a.actor })}`}
                        </span>
                        {a.after?.reason && <span className="block">“{a.after.reason}”</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </CardBody>
            </Card>
          </div>
        )}
      </div>

      {action === 'remind' && <RemindersDialog ids={[d.id]} onClose={() => setAction(null)} />}
      {(action === 'suspend' || action === 'reactivate') && <StatusDialog kind={action} business={d} onClose={() => setAction(null)} />}
      {(action === 'extend' || action === 'cancel' || action === 'resume') && running && <PlanDialog kind={action} business={d} periodEnd={running.currentPeriodEnd} onClose={() => setAction(null)} />}
      {action && typeof action === 'object' && <ResetDialog business={d} member={action.reset} onClose={() => setAction(null)} />}
    </>
  );
}

function useDone(onClose: () => void) {
  const qc = useQueryClient();
  return async () => {
    await qc.invalidateQueries({ queryKey: ['platform'] });
    onClose();
  };
}

function StatusDialog({ kind, business, onClose }: { kind: 'suspend' | 'reactivate'; business: Detail; onClose: () => void }) {
  const t = useDT('platform');
  const toast = useToast();
  const done = useDone(onClose);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const suspending = kind === 'suspend';
  const run = useMutation({
    mutationFn: () =>
      suspending
        ? apiFetch(`/v1/platform/tenants/${business.id}/suspend`, { method: 'POST', body: { reason: reason.trim() } })
        : apiFetch(`/v1/platform/tenants/${business.id}/reactivate`, { method: 'POST' }),
    onSuccess: async () => {
      toast.show(t(suspending ? 'suspendedToast' : 'reactivatedToast', { name: business.name }));
      await done();
    },
    onError: (e) => setError(isApiError(e, 'VALIDATION_ERROR') ? t('reasonInvalid') : e instanceof Error ? e.message : t('failed')),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (suspending && reason.trim().length < 5) return setError(t('reasonInvalid'));
    setError(null);
    run.mutate();
  };
  return (
    <Dialog open onClose={onClose} title={t(suspending ? 'suspendTitle' : 'reactivateTitle', { name: business.name })} description={t(suspending ? 'suspendBody' : 'reactivateBody')}>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {suspending && <Textarea label={t('reason')} hint={t('reasonHint')} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} error={error ?? undefined} autoFocus />}
        {!suspending && error && (
          <Alert tone="danger" live>
            {error}
          </Alert>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" variant={suspending ? 'danger' : 'primary'} loading={run.isPending}>
            {t(suspending ? 'suspendConfirm' : 'reactivateConfirm')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function PlanDialog({ kind, business, periodEnd, onClose }: { kind: 'extend' | 'cancel' | 'resume'; business: Detail; periodEnd: string; onClose: () => void }) {
  const t = useDT('platform.detail');
  const tp = useDT('platform');
  const toast = useToast();
  const done = useDone(onClose);
  const [days, setDays] = useState('7');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: () =>
      apiFetch<{ periodEnd: string }>(`/v1/platform/tenants/${business.id}/subscription/${kind}`, {
        method: 'POST',
        body: kind === 'extend' ? { days: Number(days), reason: reason.trim() } : { reason: reason.trim() },
      }),
    onSuccess: async (r) => {
      toast.show(kind === 'extend' ? t('extended', { date: shortDate(r.periodEnd) }) : kind === 'cancel' ? t('canceled', { date: shortDate(r.periodEnd) }) : t('resumed'));
      await done();
    },
    onError: (e) => setError(e instanceof Error ? e.message : t('failed')),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 5) return setError(t('reasonInvalid'));
    if (kind === 'extend' && !(/^\d+$/.test(days) && Number(days) >= 1 && Number(days) <= 365)) return setError(t('daysInvalid'));
    setError(null);
    run.mutate();
  };
  const title = kind === 'extend' ? t('extendTitle', { name: business.name }) : kind === 'cancel' ? t('cancelTitle', { name: business.name }) : t('resumeTitle', { name: business.name });
  const body = kind === 'extend' ? t('extendBody') : kind === 'cancel' ? t('cancelBody', { date: shortDate(periodEnd) }) : t('resumeBody', { date: shortDate(periodEnd) });
  return (
    <Dialog open onClose={onClose} title={title} description={body}>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {kind === 'extend' && <Input label={t('days')} type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} wrapperClassName="max-w-32" />}
        <Textarea label={t('reason')} hint={t('reasonHint')} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} error={error ?? undefined} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {tp('cancel')}
          </Button>
          <Button type="submit" variant={kind === 'cancel' ? 'danger' : 'primary'} loading={run.isPending}>
            {kind === 'extend' ? t('extendConfirm') : kind === 'cancel' ? t('cancelConfirm') : t('resumeConfirm')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function ResetDialog({ business, member, onClose }: { business: Detail; member: Member; onClose: () => void }) {
  const t = useDT('platform.detail');
  const tp = useDT('platform');
  const toast = useToast();
  const done = useDone(onClose);
  const run = useMutation({
    mutationFn: () => apiFetch<{ email: string }>(`/v1/platform/tenants/${business.id}/members/${member.userId}/reset-password`, { method: 'POST' }),
    onSuccess: async (r) => {
      toast.show(t('resetDone', { email: r.email }));
      await done();
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('resetTitle', { name: member.name })}
      description={t('resetBody', { email: member.email })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {tp('cancel')}
          </Button>
          <Button variant="danger" loading={run.isPending} onClick={() => run.mutate()}>
            {t('resetConfirm')}
          </Button>
        </>
      }
    >
      <Alert tone="warning">{t('resetCheck', { name: member.name })}</Alert>
      {run.isError && (
        <Alert tone="danger" live className="mt-3">
          {run.error instanceof Error ? run.error.message : t('failed')}
        </Alert>
      )}
    </Dialog>
  );
}

function Notes({ id, notes, canWrite }: { id: string; notes: Detail['notes']; canWrite: boolean }) {
  const t = useDT('platform.detail');
  const toast = useToast();
  const qc = useQueryClient();
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: () => apiFetch(`/v1/platform/tenants/${id}/notes`, { method: 'POST', body: { body: body.trim() } }),
    onSuccess: async () => {
      setBody('');
      toast.show(t('noteSaved'));
      await qc.invalidateQueries({ queryKey: ['platform', 'tenant', id] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : t('failed')),
  });
  return (
    <Card>
      <CardHeader title={t('notes')} description={t('notesHint')} />
      <CardBody className="flex flex-col gap-4">
        {canWrite && (
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (!body.trim()) return setError(t('notePlaceholder'));
              setError(null);
              add.mutate();
            }}
            className="flex flex-col gap-2"
          >
            <Textarea label={t('addNote')} placeholder={t('notePlaceholder')} value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} error={error ?? undefined} />
            <Button type="submit" className="self-start" loading={add.isPending}>
              {t('addNote')}
            </Button>
          </form>
        )}
        {notes.length === 0 ? (
          <p className="text-sm text-ink-muted">{t('noNotes')}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {notes.map((n) => (
              <li key={n.id} className="rounded-xl bg-surface-muted px-4 py-3">
                <p className="whitespace-pre-wrap text-[15px]">{n.body}</p>
                <p className="mt-1 text-xs text-ink-muted">
                  {n.author ?? '—'} · {when(n.at)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
