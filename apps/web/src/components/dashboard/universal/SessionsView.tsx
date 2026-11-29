'use client';
import { useState, type FormEvent } from 'react';
import { DateTime } from 'luxon';
import { CalendarRange, ChevronLeft, ChevronRight, Plus, Repeat, TriangleAlert, Users } from 'lucide-react';
import { bulkSessionsSchema, cancelSessionSchema, createSessionSchema, patchSessionSchema } from '@tanco/shared';
import { isApiError } from '@/lib/api';
import { canManage, useAuth } from '@/lib/auth';
import { addDays, localToIso, todayIn } from '@/lib/format';
import type { AdminSession, BulkSessionsResponse, Service } from '@/lib/types-admin';
import { Alert, Badge, Button, Dialog, EmptyState, ErrorState, Input, Select, Skeleton, Textarea, cn, useToast } from '@/components/ui';
import { asItems, useAdminMutation, useAdminQuery, type ListResponse } from '../hooks';
import { PageHeader } from '../PageHeader';
import { useResources, useServices, useTenant } from './hooks';
import { useDT } from './i18n';

/** Monday of the week containing a local date. */
export function weekStart(date: string): string {
  const d = DateTime.fromISO(date);
  return d.minus({ days: d.weekday - 1 }).toISODate()!;
}

/** Conflicts/skips from a bulk create, whichever shape the API used (200 body or 409 details). */
export function bulkProblems(res: BulkSessionsResponse | Record<string, unknown> | undefined): { when: string; reason: string }[] {
  const r = (res ?? {}) as BulkSessionsResponse;
  return [...(r.conflicts ?? []).map((c) => (typeof c === 'string' ? { date: c, reason: 'RESOURCE_BUSY' } : c)), ...(r.skipped ?? [])].map((c) =>
    typeof c === 'string' ? { when: c, reason: '' } : { when: c.startAt ?? c.date ?? '', reason: c.reason ?? c.message ?? '' },
  );
}

export function bulkCreatedCount(res: BulkSessionsResponse | undefined): number {
  if (!res) return 0;
  if (typeof res.created === 'number') return res.created;
  if (Array.isArray(res.created)) return res.created.length;
  if (Array.isArray(res.items)) return res.items.length;
  return res.count ?? 0;
}

export function SessionsView() {
  const tenant = useTenant();
  if (tenant.isPending) return <Skeleton className="h-96" />;
  if (tenant.isError) return <ErrorState error={tenant.error} onRetry={() => tenant.refetch()} />;
  return <Sessions zone={tenant.data!.timeZone} />;
}

function Sessions({ zone }: { zone: string }) {
  const t = useDT('dashboard.sessions');
  const tw = useDT('dashboard.weekdaysShort');
  const { role } = useAuth();
  const editable = canManage(role);
  const today = todayIn(zone);
  const [week, setWeek] = useState(weekStart(today));
  const [serviceId, setServiceId] = useState('');
  const [dialog, setDialog] = useState<'single' | 'bulk' | null>(null);
  const [editing, setEditing] = useState<AdminSession | null>(null);
  const services = useServices();
  const classServices = services.items.filter((s) => s.model === 'CAPACITY_SESSION');
  const q = useAdminQuery<ListResponse<AdminSession>>(['sessions', week, serviceId], '/v1/admin/sessions', { from: week, to: addDays(week, 6), serviceId: serviceId || undefined });
  const list = asItems(q.data).sort((a, b) => a.startAt.localeCompare(b.startAt));
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const svcName = (id: string) => classServices.find((s) => s.id === id)?.name ?? '';

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('subtitle')}
        actions={
          editable &&
          classServices.length > 0 && (
            <>
              <Button variant="secondary" onClick={() => setDialog('single')}>
                <Plus size={16} aria-hidden="true" />
                {t('newSingle')}
              </Button>
              <Button onClick={() => setDialog('bulk')}>
                <Repeat size={16} aria-hidden="true" />
                {t('newBulk')}
              </Button>
            </>
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-xl border border-line-strong bg-surface">
            <button type="button" onClick={() => setWeek(addDays(week, -7))} className="flex h-11 w-11 items-center justify-center rounded-l-xl hover:bg-surface-muted" aria-label={t('prevWeek')}>
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <span className="tabular border-x border-line px-3 py-2.5 text-[15px] font-medium" aria-live="polite">
              {DateTime.fromISO(week).toFormat('d LLL')} – {DateTime.fromISO(addDays(week, 6)).toFormat('d LLL yyyy')}
            </span>
            <button type="button" onClick={() => setWeek(addDays(week, 7))} className="flex h-11 w-11 items-center justify-center rounded-r-xl hover:bg-surface-muted" aria-label={t('nextWeek')}>
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
          {week !== weekStart(today) && (
            <Button variant="secondary" onClick={() => setWeek(weekStart(today))}>
              {t('thisWeek')}
            </Button>
          )}
        </div>
        {classServices.length > 1 && (
          <Select label={t('service')} value={serviceId} onChange={(e) => setServiceId(e.target.value)} wrapperClassName="w-64">
            <option value="">{t('allServices')}</option>
            {classServices.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        )}
      </div>

      {services.isPending || q.isPending ? (
        <Skeleton className="h-96" />
      ) : classServices.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong bg-surface">
          <EmptyState icon={CalendarRange} title={t('noClassesTitle')} description={t('noClassesBody')} />
        </div>
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className="grid gap-3 md:grid-cols-7">
          {days.map((d) => {
            const items = list.filter((s) => DateTime.fromISO(s.startAt).setZone(zone).toISODate() === d);
            return (
              <section key={d} aria-labelledby={`day-${d}`} className={cn('flex min-h-40 flex-col rounded-2xl border bg-surface p-2', d === today ? 'border-brand' : 'border-line')}>
                <h2 id={`day-${d}`} className="mb-2 px-1 text-sm font-semibold">
                  {tw(String(DateTime.fromISO(d).weekday))} {DateTime.fromISO(d).toFormat('d')}
                  {d === today && <span className="ml-1 text-xs font-normal text-brand">· {t('today')}</span>}
                </h2>
                {items.length === 0 ? (
                  <p className="px-1 text-xs text-ink-subtle">{t('none')}</p>
                ) : (
                  <ul className="flex flex-col gap-1.5">
                    {items.map((s) => {
                      const booked = s.booked ?? 0;
                      const cancelled = s.status === 'CANCELLED';
                      return (
                        <li key={s.id}>
                          <button
                            type="button"
                            onClick={() => setEditing(s)}
                            className={cn('flex min-h-11 w-full flex-col rounded-xl border px-2 py-1.5 text-left text-xs', cancelled ? 'border-line bg-surface-muted text-ink-subtle line-through' : booked >= s.capacity ? 'border-warning/40 bg-warning-soft' : 'border-info/30 bg-info-soft')}
                          >
                            <span className="font-semibold text-ink">{DateTime.fromISO(s.startAt).setZone(zone).toFormat('h:mm a')}</span>
                            <span className="truncate">{s.serviceName ?? svcName(s.serviceId)}</span>
                            <span className="flex items-center gap-1">
                              <Users size={11} aria-hidden="true" />
                              {cancelled ? t('cancelled') : t('booked', { booked, capacity: s.capacity })}
                            </span>
                            {s.resourceName && <span className="truncate text-ink-muted">{s.resourceName}</span>}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}

      <Dialog open={dialog === 'single'} onClose={() => setDialog(null)} title={t('singleTitle')}>
        {dialog === 'single' && <SingleForm zone={zone} services={classServices} defaultService={serviceId} onDone={() => setDialog(null)} />}
      </Dialog>
      <Dialog open={dialog === 'bulk'} onClose={() => setDialog(null)} title={t('bulkTitle')} description={t('bulkBody')} className="max-w-xl">
        {dialog === 'bulk' && <BulkForm today={today} services={classServices} defaultService={serviceId} onDone={() => setDialog(null)} />}
      </Dialog>
      <Dialog open={!!editing} onClose={() => setEditing(null)} title={editing ? `${editing.serviceName ?? svcName(editing.serviceId)} · ${DateTime.fromISO(editing.startAt).setZone(zone).toFormat('ccc d LLL, h:mm a')}` : ''}>
        {editing && <EditSession key={editing.id} session={editing} editable={editable} onDone={() => setEditing(null)} />}
      </Dialog>
    </>
  );
}

function ResourceSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useDT('dashboard.sessions');
  const resources = useResources();
  return (
    <Select label={t('instructor')} optional={t('optional')} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('noInstructor')}</option>
      {resources.items
        .filter((r) => r.active)
        .map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
    </Select>
  );
}

function SingleForm({ zone, services, defaultService, onDone }: { zone: string; services: Service[]; defaultService: string; onDone: () => void }) {
  const t = useDT('dashboard.sessions');
  const toast = useToast();
  const [v, setV] = useState({ serviceId: defaultService || services[0]?.id || '', date: todayIn(zone), time: '09:00', capacity: '', resourceId: '', note: '' });
  const [error, setError] = useState<string | null>(null);
  const create = useAdminMutation<Record<string, unknown>>((body) => ({ path: '/v1/admin/sessions', method: 'POST', body }), { invalidate: [['sessions']] });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = {
      serviceId: v.serviceId,
      startAt: localToIso(v.date, v.time, zone),
      ...(v.capacity ? { capacity: Number(v.capacity) } : {}),
      ...(v.resourceId ? { resourceId: v.resourceId } : {}),
      ...(v.note.trim() ? { note: v.note.trim() } : {}),
    };
    const parsed = createSessionSchema.safeParse(body);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? t('failed'));
    setError(null);
    try {
      await create.mutateAsync(body);
      toast.show(t('created'));
      onDone();
    } catch (err) {
      setError(isApiError(err, 'SLOT_UNAVAILABLE') ? t('conflict') : err instanceof Error ? err.message : t('failed'));
    }
  };
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      {error && (
        <Alert tone="danger" live>
          {error}
        </Alert>
      )}
      <Select label={t('service')} value={v.serviceId} onChange={(e) => setV({ ...v, serviceId: e.target.value })}>
        {services.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </Select>
      <div className="grid grid-cols-2 gap-3">
        <Input label={t('date')} type="date" value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} />
        <Input label={t('startTime')} type="time" value={v.time} onChange={(e) => setV({ ...v, time: e.target.value })} />
        <Input label={t('capacity')} optional={t('optional')} hint={t('capacityHint')} type="number" min={1} value={v.capacity} onChange={(e) => setV({ ...v, capacity: e.target.value })} />
        <ResourceSelect value={v.resourceId} onChange={(resourceId) => setV({ ...v, resourceId })} />
      </div>
      <Input label={t('note')} optional={t('optional')} maxLength={300} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          {t('cancel')}
        </Button>
        <Button type="submit" loading={create.isPending}>
          {t('create')}
        </Button>
      </div>
    </form>
  );
}

function BulkForm({ today, services, defaultService, onDone }: { today: string; services: Service[]; defaultService: string; onDone: () => void }) {
  const t = useDT('dashboard.sessions');
  const tw = useDT('dashboard.weekdaysShort');
  const toast = useToast();
  const [v, setV] = useState({ serviceId: defaultService || services[0]?.id || '', weekdays: [1, 3, 5] as number[], startTime: '18:00', from: today, to: addDays(today, 55), capacity: '', resourceId: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ created: number; problems: { when: string; reason: string }[] } | null>(null);
  const create = useAdminMutation<Record<string, unknown>, BulkSessionsResponse>((body) => ({ path: '/v1/admin/sessions/bulk', method: 'POST', body }), { invalidate: [['sessions']] });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = { serviceId: v.serviceId, weekdays: [...v.weekdays].sort(), startTime: v.startTime, from: v.from, to: v.to, ...(v.capacity ? { capacity: Number(v.capacity) } : {}), ...(v.resourceId ? { resourceId: v.resourceId } : {}) };
    const parsed = bulkSessionsSchema.safeParse(body);
    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const i of parsed.error.issues) errs[String(i.path[0])] ??= i.path[0] === 'to' ? t('rangeError') : i.path[0] === 'weekdays' ? t('weekdaysError') : i.message;
      return setErrors(errs);
    }
    setErrors({});
    setError(null);
    try {
      const res = await create.mutateAsync(body);
      const created = bulkCreatedCount(res);
      const problems = bulkProblems(res);
      toast.show(t('bulkCreated', { count: created }));
      if (problems.length) setResult({ created, problems });
      else onDone();
    } catch (err) {
      if (isApiError(err) && bulkProblems(err.details).length) setResult({ created: 0, problems: bulkProblems(err.details) });
      else if (isApiError(err, 'VALIDATION_ERROR') && Object.keys(err.fieldErrors()).length) setErrors(err.fieldErrors());
      else setError(err instanceof Error ? err.message : t('failed'));
    }
  };

  if (result)
    return (
      <div className="flex flex-col gap-4">
        <Alert tone="warning" title={t('conflictsTitle', { count: result.problems.length })} live>
          {t('conflictsBody', { created: result.created })}
        </Alert>
        <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-xl border border-line">
          {result.problems.map((p, i) => (
            <li key={i} className="flex items-start gap-2 px-3 py-2 text-sm">
              <TriangleAlert size={14} aria-hidden="true" className="mt-0.5 text-warning" />
              <span>
                <span className="font-semibold">{p.when.length > 10 ? DateTime.fromISO(p.when).toFormat('ccc d LLL yyyy, h:mm a') : p.when}</span>
                {p.reason && <span className="text-ink-muted"> — {t.has(`reasons.${p.reason}`) ? t(`reasons.${p.reason}`) : p.reason}</span>}
              </span>
            </li>
          ))}
        </ul>
        <div className="flex justify-end">
          <Button onClick={onDone}>{t('done')}</Button>
        </div>
      </div>
    );

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      {error && (
        <Alert tone="danger" live>
          {error}
        </Alert>
      )}
      <Select label={t('service')} value={v.serviceId} onChange={(e) => setV({ ...v, serviceId: e.target.value })}>
        {services.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </Select>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">{t('weekdays')}</legend>
        <div className="flex flex-wrap gap-1.5">
          {[1, 2, 3, 4, 5, 6, 7].map((wd) => {
            const on = v.weekdays.includes(wd);
            return (
              <button
                key={wd}
                type="button"
                aria-pressed={on}
                onClick={() => setV({ ...v, weekdays: on ? v.weekdays.filter((x) => x !== wd) : [...v.weekdays, wd] })}
                className={cn('min-h-11 min-w-12 rounded-xl border px-3 text-sm font-semibold', on ? 'border-brand bg-brand text-brand-ink' : 'border-line-strong bg-surface')}
              >
                {tw(String(wd))}
              </button>
            );
          })}
        </div>
        {errors.weekdays && (
          <p role="alert" className="mt-1 text-[13px] font-medium text-danger">
            {errors.weekdays}
          </p>
        )}
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <Input label={t('startTime')} type="time" value={v.startTime} onChange={(e) => setV({ ...v, startTime: e.target.value })} error={errors.startTime} />
        <Input label={t('capacity')} optional={t('optional')} hint={t('capacityHint')} type="number" min={1} value={v.capacity} onChange={(e) => setV({ ...v, capacity: e.target.value })} error={errors.capacity} />
        <Input label={t('from')} type="date" value={v.from} onChange={(e) => setV({ ...v, from: e.target.value })} error={errors.from} />
        <Input label={t('to')} type="date" min={v.from} value={v.to} onChange={(e) => setV({ ...v, to: e.target.value })} error={errors.to} hint={t('rangeHint')} />
      </div>
      <ResourceSelect value={v.resourceId} onChange={(resourceId) => setV({ ...v, resourceId })} />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          {t('cancel')}
        </Button>
        <Button type="submit" loading={create.isPending}>
          {t('createBulk')}
        </Button>
      </div>
    </form>
  );
}

function EditSession({ session: s, editable, onDone }: { session: AdminSession; editable: boolean; onDone: () => void }) {
  const t = useDT('dashboard.sessions');
  const toast = useToast();
  const booked = s.booked ?? 0;
  const [capacity, setCapacity] = useState(String(s.capacity));
  const [note, setNote] = useState(s.note ?? '');
  const [cancelMode, setCancelMode] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const patch = useAdminMutation<Record<string, unknown>>((body) => ({ path: `/v1/admin/sessions/${s.id}`, method: 'PATCH', body }), { invalidate: [['sessions']] });
  const cancel = useAdminMutation<{ reason: string }>((body) => ({ path: `/v1/admin/sessions/${s.id}/cancel`, method: 'POST', body }), { invalidate: [['sessions'], ['bookings']] });
  const cancelled = s.status === 'CANCELLED';

  const save = async () => {
    const cap = Number(capacity);
    if (!Number.isInteger(cap) || cap < Math.max(1, booked)) return setError(t('capacityError', { booked }));
    const body = { capacity: cap, note: note.trim() || null };
    if (!patchSessionSchema.safeParse(body).success) return setError(t('failed'));
    setError(null);
    try {
      await patch.mutateAsync(body);
      toast.show(t('saved'));
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('failed'));
    }
  };

  const doCancel = async () => {
    if (!cancelSessionSchema.safeParse({ reason }).success) return setError(t('reasonRequired'));
    setError(null);
    try {
      await cancel.mutateAsync({ reason: reason.trim() });
      toast.show(t('cancelledToast'));
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('failed'));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {error && (
        <Alert tone="danger" live>
          {error}
        </Alert>
      )}
      <div className="flex flex-wrap gap-2">
        <Badge tone={cancelled ? 'danger' : 'info'}>{cancelled ? t('cancelled') : t('scheduled')}</Badge>
        <Badge>{t('booked', { booked, capacity: s.capacity })}</Badge>
        {s.resourceName && <Badge>{s.resourceName}</Badge>}
      </div>
      {!cancelMode ? (
        <>
          <Input label={t('capacity')} type="number" min={Math.max(1, booked)} value={capacity} onChange={(e) => setCapacity(e.target.value)} hint={t('capacityMin', { booked })} disabled={!editable || cancelled} />
          <Textarea label={t('note')} optional={t('optional')} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} disabled={!editable || cancelled} />
          {editable && !cancelled && (
            <div className="flex flex-wrap justify-between gap-2">
              <Button variant="ghost" className="text-danger" onClick={() => setCancelMode(true)}>
                {t('cancelSession')}
              </Button>
              <Button onClick={save} loading={patch.isPending}>
                {t('save')}
              </Button>
            </div>
          )}
        </>
      ) : (
        <>
          <Alert tone="warning" title={t('cancelWarnTitle')}>
            {t('cancelWarnBody', { count: booked })}
          </Alert>
          <Textarea label={t('reason')} required value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} hint={t('reasonHint')} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCancelMode(false)}>
              {t('keepSession')}
            </Button>
            <Button variant="danger" onClick={doCancel} loading={cancel.isPending}>
              {t('confirmCancel')}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
