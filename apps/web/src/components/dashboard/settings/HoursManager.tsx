'use client';
import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { CalendarOff, Pencil, Plus, Trash2 } from 'lucide-react';
import { canManage, useAuth } from '@/lib/auth';
import { formatLongDate, hhmmLabel, todayIn, WEEKDAYS } from '@/lib/format';
import type { Closure, ServicePeriod } from '@/lib/types';
import { Alert, Button, Card, CardBody, CardHeader, Dialog, EmptyState, ErrorState, Input, Skeleton, cn, useToast } from '@/components/ui';
import { useAdminMutation, useAdminQuery, useRestaurant } from '../hooks';

type PeriodDraft = { id?: string; name: string; weekdays: number[]; startTime: string; endTime: string };

export function HoursManager() {
  const t = useTranslations('dashboard.settings.hours');
  const toast = useToast();
  const { role } = useAuth();
  const editable = canManage(role);
  const restaurant = useRestaurant();
  const q = useAdminQuery<{ servicePeriods: ServicePeriod[]; closures: Closure[] }>(['availability-rules'], '/v1/admin/availability-rules');
  const [draft, setDraft] = useState<PeriodDraft | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [closure, setClosure] = useState({ date: '', reason: '' });
  const [closureError, setClosureError] = useState<string | null>(null);

  const createPeriod = useAdminMutation<Omit<ServicePeriod, 'id'>>((body) => ({ path: '/v1/admin/availability-rules/periods', method: 'POST', body }));
  const updatePeriod = useAdminMutation<ServicePeriod>(({ id, ...body }) => ({ path: `/v1/admin/availability-rules/periods/${id}`, method: 'PUT', body }));
  const deletePeriod = useAdminMutation<ServicePeriod>((p) => ({ path: `/v1/admin/availability-rules/periods/${p.id}`, method: 'DELETE' }));
  const addClosure = useAdminMutation<{ date: string; reason?: string }>((body) => ({ path: '/v1/admin/availability-rules/closures', method: 'POST', body }));
  const deleteClosure = useAdminMutation<Closure>((c) => ({ path: `/v1/admin/availability-rules/closures/${c.id}`, method: 'DELETE' }));

  if (q.isPending) return <Skeleton className="h-96" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;

  const periods = q.data.servicePeriods ?? [];
  const today = todayIn(restaurant.data?.timeZone ?? 'UTC');
  const closures = (q.data.closures ?? []).filter((c) => c.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  const onError = (e: unknown) => toast.show(e instanceof Error ? e.message : t('failed'), 'error');

  const submitDraft = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    if (!draft.name.trim() || draft.weekdays.length === 0) return setDraftError(t('errors.required'));
    if (draft.endTime <= draft.startTime) return setDraftError(t('errors.order'));
    setDraftError(null);
    try {
      if (draft.id) {
        await updatePeriod.mutateAsync({ id: draft.id, name: draft.name.trim(), weekday: draft.weekdays[0]!, startTime: draft.startTime, endTime: draft.endTime });
      } else {
        for (const weekday of draft.weekdays) await createPeriod.mutateAsync({ name: draft.name.trim(), weekday, startTime: draft.startTime, endTime: draft.endTime });
      }
      toast.show(t('saved'));
      setDraft(null);
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : t('failed'));
    }
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
      <Card>
        <CardHeader
          title={t('periodsTitle')}
          description={t('periodsBody')}
          action={
            editable ? (
              <Button size="sm" className="min-h-10" onClick={() => setDraft({ name: 'Dinner', weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '18:00', endTime: '22:00' })}>
                <Plus size={16} aria-hidden="true" />
                {t('addPeriod')}
              </Button>
            ) : undefined
          }
        />
        <ul className="divide-y divide-line">
          {WEEKDAYS.map((day, i) => {
            const list = periods.filter((p) => p.weekday === i + 1).sort((a, b) => a.startTime.localeCompare(b.startTime));
            return (
              <li key={day} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center">
                <span className="w-28 shrink-0 font-semibold">{t(`days.${i + 1}` as 'days.1')}</span>
                {list.length === 0 ? (
                  <span className="text-sm text-ink-subtle">{t('closed')}</span>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {list.map((p) => (
                      <span key={p.id} className="inline-flex items-center gap-1 rounded-xl border border-line bg-canvas py-1 pl-3 pr-1 text-sm">
                        <span className="font-medium">{p.name}</span>
                        <span className="tabular text-ink-muted">
                          {hhmmLabel(p.startTime)}–{hhmmLabel(p.endTime)}
                        </span>
                        {editable && (
                          <>
                            <button type="button" className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-surface-muted" aria-label={t('editPeriod', { name: p.name, day })} onClick={() => setDraft({ id: p.id, name: p.name, weekdays: [p.weekday], startTime: p.startTime, endTime: p.endTime })}>
                              <Pencil size={14} aria-hidden="true" />
                            </button>
                            <button type="button" className="flex h-9 w-9 items-center justify-center rounded-lg text-danger hover:bg-danger-soft" aria-label={t('deletePeriod', { name: p.name, day })} onClick={() => deletePeriod.mutateAsync(p).catch(onError)}>
                              <Trash2 size={14} aria-hidden="true" />
                            </button>
                          </>
                        )}
                      </span>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      <Card className="self-start">
        <CardHeader title={t('closuresTitle')} description={t('closuresBody')} />
        <CardBody className="flex flex-col gap-4">
          {closures.length === 0 ? (
            <EmptyState icon={CalendarOff} title={t('noClosures')} className="py-6" />
          ) : (
            <ul className="divide-y divide-line">
              {closures.map((c) => (
                <li key={c.id} className="flex min-h-12 items-center gap-2">
                  <span className="flex-1">
                    <span className="block font-medium">{formatLongDate(c.date)}</span>
                    {c.reason && <span className="block text-sm text-ink-muted">{c.reason}</span>}
                  </span>
                  {editable && (
                    <Button variant="ghost" size="sm" className="h-10 w-10 px-0 text-danger" aria-label={t('deleteClosure', { date: formatLongDate(c.date) })} onClick={() => deleteClosure.mutateAsync(c).catch(onError)}>
                      <Trash2 size={15} aria-hidden="true" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {editable && (
            <form
              noValidate
              className="flex flex-col gap-3 border-t border-line pt-4"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!closure.date) return setClosureError(t('errors.date'));
                setClosureError(null);
                try {
                  await addClosure.mutateAsync({ date: closure.date, ...(closure.reason.trim() ? { reason: closure.reason.trim() } : {}) });
                  setClosure({ date: '', reason: '' });
                  toast.show(t('closureAdded'));
                } catch (err) {
                  setClosureError(err instanceof Error ? err.message : t('failed'));
                }
              }}
            >
              <Input label={t('closureDate')} type="date" min={today} value={closure.date} onChange={(e) => setClosure({ ...closure, date: e.target.value })} error={closureError ?? undefined} />
              <Input label={t('closureReason')} optional={t('optional')} value={closure.reason} onChange={(e) => setClosure({ ...closure, reason: e.target.value })} maxLength={200} placeholder={t('closureReasonPlaceholder')} />
              <Button type="submit" variant="secondary" loading={addClosure.isPending}>
                {t('addClosure')}
              </Button>
            </form>
          )}
        </CardBody>
      </Card>

      <Dialog
        open={!!draft}
        onClose={() => setDraft(null)}
        title={draft?.id ? t('editPeriodTitle') : t('addPeriodTitle')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDraft(null)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="period-form" loading={createPeriod.isPending || updatePeriod.isPending}>
              {t('save')}
            </Button>
          </>
        }
      >
        {draft && (
          <form id="period-form" noValidate onSubmit={submitDraft} className="flex flex-col gap-4">
            {draftError && (
              <Alert tone="danger" live>
                {draftError}
              </Alert>
            )}
            <Input label={t('periodName')} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={40} hint={t('periodNameHint')} />
            <fieldset>
              <legend className="mb-2 text-sm font-medium">{draft.id ? t('day') : t('days.label')}</legend>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAYS.map((day, i) => {
                  const n = i + 1;
                  const on = draft.weekdays.includes(n);
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setDraft({ ...draft, weekdays: draft.id ? [n] : on ? draft.weekdays.filter((x) => x !== n) : [...draft.weekdays, n].sort() })}
                      className={cn('min-h-11 min-w-12 rounded-xl border px-3 text-sm font-medium', on ? 'border-brand bg-brand text-white' : 'border-line-strong bg-surface hover:bg-surface-muted')}
                    >
                      {day.slice(0, 3)}
                    </button>
                  );
                })}
              </div>
            </fieldset>
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('start')} type="time" step={900} value={draft.startTime} onChange={(e) => setDraft({ ...draft, startTime: e.target.value })} />
              <Input label={t('end')} type="time" step={900} value={draft.endTime} onChange={(e) => setDraft({ ...draft, endTime: e.target.value })} hint={t('endHint')} />
            </div>
          </form>
        )}
      </Dialog>
    </div>
  );
}
