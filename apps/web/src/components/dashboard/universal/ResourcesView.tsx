'use client';
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { DateTime } from 'luxon';
import {
  Boxes,
  CalendarOff,
  Clock3,
  Copy,
  Pencil,
  Plus,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import {
  RESOURCE_TYPES,
  blackoutSchema,
  createResourceSchema,
  resourceHoursSchema,
  type ResourceType,
} from '@tanco/shared';
import { isApiError } from '@/lib/api';
import { canManage, useAuth } from '@/lib/auth';
import { addDays, formatDateTime, localToIso, todayIn } from '@/lib/format';
import type {
  Blackout,
  BlackoutCreateResponse,
  Resource,
  ResourceHoursRow,
} from '@/lib/types-admin';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  Dialog,
  EmptyState,
  ErrorState,
  Input,
  Select,
  Skeleton,
  Textarea,
  cn,
  useToast,
} from '@/components/ui';
import { asItems, useAdminMutation, useAdminQuery, type ListResponse } from '../hooks';
import { PageHeader } from '../PageHeader';
import { useResources, useServices, useTenant } from './hooks';
import { linkedServiceIds, planLinks, roleForResource } from './resource-links';
import { useDT } from './i18n';
import { StatusBadge } from './status';

type ResourceDraft = {
  id?: string;
  type: ResourceType;
  name: string;
  description: string;
  capacity: number;
  color: string;
  active: boolean;
};

export function ResourcesView() {
  const t = useDT('dashboard.resources');
  const tr = useDT('dashboard.resourceTypesPlural');
  const tt = useDT('dashboard.resourceTypes');
  const toast = useToast();
  const { role } = useAuth();
  const editable = canManage(role);
  const tenant = useTenant();
  const zone = tenant.data?.timeZone ?? 'UTC';
  const resources = useResources();
  const services = useServices();
  const usedBy = (id: string) =>
    services.items.filter((x) => (x.links ?? []).some((l) => l.resourceId === id)).length;
  const [draft, setDraft] = useState<ResourceDraft | null>(null);
  const [hoursFor, setHoursFor] = useState<Resource | null>(null);
  const toggle = useAdminMutation<Resource>(
    (r) => ({ path: `/v1/admin/resources/${r.id}`, method: 'PATCH', body: { active: !r.active } }),
    { invalidate: [['resources']] },
  );

  const groups = RESOURCE_TYPES.map((ty) => ({
    ty,
    items: resources.items
      .filter((r) => r.type === ty)
      .sort(
        (a, b) =>
          Number(b.active) - Number(a.active) ||
          a.sortOrder - b.sortOrder ||
          a.name.localeCompare(b.name),
      ),
  })).filter((g) => g.items.length);

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('subtitle')}
        actions={
          editable && (
            <Button
              onClick={() =>
                setDraft({
                  type: 'STAFF',
                  name: '',
                  description: '',
                  capacity: 1,
                  color: '',
                  active: true,
                })
              }
            >
              <Plus size={16} aria-hidden="true" />
              {t('new')}
            </Button>
          )
        }
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex flex-col gap-6">
          {resources.isPending ? (
            <Skeleton className="h-80" />
          ) : resources.isError ? (
            <ErrorState error={resources.error} onRetry={() => resources.refetch()} />
          ) : groups.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line-strong bg-surface">
              <EmptyState icon={Boxes} title={t('emptyTitle')} description={t('emptyBody')} />
            </div>
          ) : (
            groups.map((g) => (
              <Card key={g.ty}>
                <CardHeader title={tr(g.ty)} description={t('count', { count: g.items.length })} />
                <ul className="divide-y divide-line">
                  {g.items.map((r) => (
                    <li
                      key={r.id}
                      className={cn(
                        'flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center',
                        !r.active && 'bg-canvas/60',
                      )}
                    >
                      <span className="flex min-w-0 flex-1 items-center gap-3">
                        <span
                          aria-hidden="true"
                          className="h-3 w-3 shrink-0 rounded-full border border-line-strong"
                          style={{ background: r.color ?? 'transparent' }}
                        />
                        <span className="min-w-0">
                          <span className="block truncate font-semibold">{r.name}</span>
                          <span className="block truncate text-sm text-ink-muted">
                            {(r.hours?.length ?? 0) > 0
                              ? t('ownHours', { count: r.hours!.length })
                              : t('followsHours')}
                            {r.capacity > 1 && r.type !== 'STAFF'
                              ? ` · ${t('capacity', { count: r.capacity })}`
                              : ''}
                            {!services.isPending && usedBy(r.id) > 0
                              ? ` · ${t('usedBy', { count: usedBy(r.id) })}`
                              : ''}
                          </span>
                        </span>
                        {!r.active && <Badge tone="warning">{t('inactive')}</Badge>}
                        {r.active && !services.isPending && usedBy(r.id) === 0 && (
                          <Badge tone="warning">{t('notUsed')}</Badge>
                        )}
                      </span>
                      {editable && (
                        <span className="flex flex-wrap gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="min-h-11"
                            onClick={() => setHoursFor(r)}
                            aria-label={t('hoursFor', { name: r.name })}
                          >
                            <Clock3 size={15} aria-hidden="true" />
                            <span className="hidden md:inline">{t('hours')}</span>
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="min-h-11"
                            onClick={() =>
                              setDraft({
                                id: r.id,
                                type: r.type,
                                name: r.name,
                                description: r.description ?? '',
                                capacity: r.capacity,
                                color: r.color ?? '',
                                active: r.active,
                              })
                            }
                            aria-label={t('editName', { name: r.name })}
                          >
                            <Pencil size={15} aria-hidden="true" />
                            <span className="hidden md:inline">{t('edit')}</span>
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="min-h-11"
                            onClick={async () => {
                              try {
                                await toggle.mutateAsync(r);
                                toast.show(
                                  r.active
                                    ? t('deactivated', { name: r.name })
                                    : t('activated', { name: r.name }),
                                );
                              } catch (e) {
                                toast.show(e instanceof Error ? e.message : t('failed'), 'error');
                              }
                            }}
                          >
                            {r.active ? t('deactivate') : t('activate')}
                            <span className="sr-only"> {r.name}</span>
                          </Button>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </Card>
            ))
          )}
        </div>
        <BlackoutsPanel zone={zone} resources={resources.items} editable={editable} />
      </div>

      <Dialog
        open={!!draft}
        onClose={() => setDraft(null)}
        title={draft?.id ? t('editTitle') : t('newTitle')}
      >
        {draft && (
          <ResourceForm
            key={draft.id ?? 'new'}
            draft={draft}
            onDone={() => setDraft(null)}
            typeLabel={tt}
          />
        )}
      </Dialog>
      <Dialog
        open={!!hoursFor}
        onClose={() => setHoursFor(null)}
        title={t('hoursTitle', { name: hoursFor?.name ?? '' })}
        description={t('hoursBody')}
        className="max-w-2xl"
      >
        {hoursFor && (
          <HoursEditor key={hoursFor.id} resource={hoursFor} onDone={() => setHoursFor(null)} />
        )}
      </Dialog>
    </>
  );
}

function ResourceForm({
  draft,
  onDone,
  typeLabel,
}: {
  draft: ResourceDraft;
  onDone: () => void;
  typeLabel: (k: string) => string;
}) {
  const t = useDT('dashboard.resources');
  const tr = useDT('dashboard.resourceTypes');
  const toast = useToast();
  const services = useServices();
  const { role } = useAuth();
  const [v, setV] = useState(draft);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState(false);
  const save = useAdminMutation<Record<string, unknown>, Resource>(
    (body) =>
      v.id
        ? { path: `/v1/admin/resources/${v.id}`, method: 'PATCH', body }
        : { path: '/v1/admin/resources', method: 'POST', body },
    {
      invalidate: [['resources']],
    },
  );
  const putLinks = useAdminMutation<{ id: string; links: { resourceId: string; role: string }[] }>(
    ({ id, links }) => ({
      path: `/v1/admin/services/${id}/resources`,
      method: 'PUT',
      body: { links },
    }),
    {
      invalidate: [['services'], ['restaurant']],
    },
  );
  const offered = services.items
    .filter((x) => x.active)
    .sort((a, b) => a.name.localeCompare(b.name));
  // Ticked services: what is linked now until the user changes something.
  const ticked = selected ?? new Set(v.id ? linkedServiceIds(services.items, v.id) : []);
  const isStaff = v.type === 'STAFF';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = {
      type: v.type,
      name: v.name.trim(),
      description: v.description.trim() || null,
      capacity: isStaff ? 1 : v.capacity,
      color: v.color || null,
    };
    const parsed = createResourceSchema.safeParse(body);
    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const i of parsed.error.issues) errs[String(i.path[0])] ??= i.message;
      setErrors(errs);
      return;
    }
    setErrors({});
    setFormError(null);
    setBusy(true);
    try {
      const saved = await save.mutateAsync(v.id ? { ...body, active: v.active } : body);
      const id = saved?.id ?? v.id;
      if (id && selected) {
        for (const plan of planLinks(services.items, { id, type: v.type }, selected))
          await putLinks.mutateAsync({ id: plan.serviceId, links: plan.links });
      }
      const count = id
        ? selected
          ? selected.size
          : linkedServiceIds(services.items, id).length
        : 0;
      toast.show(
        count
          ? t('savedLinked', { name: body.name, count })
          : t('savedUnlinked', { name: body.name }),
      );
      onDone();
    } catch (err) {
      if (isApiError(err, 'VALIDATION_ERROR')) setErrors(err.fieldErrors());
      else setFormError(err instanceof Error ? err.message : t('failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      {formError && (
        <Alert tone="danger" live reveal>
          {formError}
        </Alert>
      )}
      <Select
        label={t('type')}
        value={v.type}
        onChange={(e) => setV({ ...v, type: e.target.value as ResourceType })}
        error={errors.type}
        hint={t(`typeHint.${v.type === 'STAFF' ? 'STAFF' : 'OTHER'}`)}
      >
        {RESOURCE_TYPES.map((ty) => (
          <option key={ty} value={ty}>
            {typeLabel(ty)}
          </option>
        ))}
      </Select>
      {isStaff && (
        <Alert tone="info">
          {t('staffNotLogin')}{' '}
          {role === 'OWNER' && (
            <Link
              href="/dashboard/settings/team"
              className="font-semibold underline underline-offset-2"
            >
              {t('staffNotLoginLink')}
            </Link>
          )}
        </Alert>
      )}
      <Input
        label={isStaff ? t('nameStaff') : t('name')}
        value={v.name}
        maxLength={80}
        onChange={(e) => setV({ ...v, name: e.target.value })}
        error={errors.name}
        hint={isStaff ? t('nameStaffHint') : undefined}
        autoFocus
      />
      <Textarea
        label={t('description')}
        optional={t('optional')}
        value={v.description}
        maxLength={500}
        onChange={(e) => setV({ ...v, description: e.target.value })}
        error={errors.description}
      />
      <div className="grid grid-cols-2 gap-3">
        {!isStaff && (
          <Input
            label={t('capacityLabel')}
            hint={t('capacityHint')}
            type="number"
            min={1}
            value={v.capacity}
            onChange={(e) => setV({ ...v, capacity: Math.max(1, Number(e.target.value) || 1) })}
            error={errors.capacity}
          />
        )}
        <div className="flex flex-col gap-1.5">
          <label htmlFor="res-color" className="text-sm font-medium">
            {t('color')}
          </label>
          <div className="flex items-center gap-2">
            <input
              id="res-color"
              type="color"
              value={v.color || '#7c6f64'}
              onChange={(e) => setV({ ...v, color: e.target.value })}
              className="h-11 w-14 cursor-pointer rounded-lg border border-line-strong bg-surface"
            />
            {v.color && (
              <Button
                variant="ghost"
                size="sm"
                className="min-h-11"
                onClick={() => setV({ ...v, color: '' })}
              >
                {t('noColor')}
              </Button>
            )}
          </div>
          {errors.color && <p className="text-[13px] text-danger">{errors.color}</p>}
        </div>
      </div>
      <fieldset className="min-w-0">
        <legend className="text-sm font-medium">
          {isStaff ? t('servicesLegendStaff') : t('servicesLegend')}
        </legend>
        <p className="mb-2 text-[13px] text-ink-muted">{t('servicesHint')}</p>
        {services.isPending ? (
          <Skeleton className="h-20" />
        ) : offered.length === 0 ? (
          <p className="text-sm text-ink-muted">{t('noServicesYet')}</p>
        ) : (
          <div className="flex max-h-64 flex-col overflow-y-auto rounded-xl border border-line px-3">
            {offered.map((svc) => {
              const on = ticked.has(svc.id);
              const already = !!v.id && (svc.links ?? []).some((l) => l.resourceId === v.id);
              const plan = roleForResource(svc, v.type);
              return (
                <Checkbox
                  key={svc.id}
                  label={svc.name}
                  hint={
                    on && !already && plan.newRequirement
                      ? t('newRequirement', { type: tr(v.type).toLowerCase() })
                      : undefined
                  }
                  checked={on}
                  onChange={(e) => {
                    const next = new Set(ticked);
                    if (e.target.checked) next.add(svc.id);
                    else next.delete(svc.id);
                    setSelected(next);
                  }}
                />
              );
            })}
          </div>
        )}
        {!services.isPending && offered.length > 0 && ticked.size === 0 && (
          <p className="mt-2 text-[13px] font-medium text-warning">{t('noServicesTicked')}</p>
        )}
      </fieldset>
      {v.id && (
        <Checkbox
          label={t('activeLabel')}
          checked={v.active}
          onChange={(e) => setV({ ...v, active: e.target.checked })}
        />
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          {t('cancel')}
        </Button>
        <Button type="submit" loading={busy}>
          {t('save')}
        </Button>
      </div>
    </form>
  );
}

type DayRows = Record<number, { startTime: string; endTime: string }[]>;

export function rowsToDays(rows: readonly ResourceHoursRow[]): DayRows {
  const out: DayRows = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] };
  for (const r of rows) out[r.weekday]?.push({ startTime: r.startTime, endTime: r.endTime });
  for (const k of Object.keys(out))
    out[Number(k)]!.sort((a, b) => a.startTime.localeCompare(b.startTime));
  return out;
}

export function daysToRows(days: DayRows): ResourceHoursRow[] {
  return Object.entries(days).flatMap(([wd, list]) =>
    list.map((x) => ({ weekday: Number(wd), startTime: x.startTime, endTime: x.endTime })),
  );
}

function HoursEditor({ resource, onDone }: { resource: Resource; onDone: () => void }) {
  const t = useDT('dashboard.resources');
  const th = useDT('dashboard.weekdays');
  const toast = useToast();
  const [follows, setFollows] = useState(!(resource.hours?.length ?? 0));
  const [days, setDays] = useState<DayRows>(() => {
    const d = rowsToDays(resource.hours ?? []);
    if (!(resource.hours?.length ?? 0))
      for (const wd of [1, 2, 3, 4, 5]) d[wd] = [{ startTime: '09:00', endTime: '17:00' }];
    return d;
  });
  const [error, setError] = useState<string | null>(null);
  const save = useAdminMutation<{ hours: ResourceHoursRow[] }>(
    (body) => ({ path: `/v1/admin/resources/${resource.id}/hours`, method: 'PUT', body }),
    { invalidate: [['resources']] },
  );

  const update = (wd: number, i: number, patch: Partial<{ startTime: string; endTime: string }>) =>
    setDays((d) => ({ ...d, [wd]: d[wd]!.map((x, j) => (j === i ? { ...x, ...patch } : x)) }));

  const submit = async () => {
    const hours = follows ? [] : daysToRows(days);
    const parsed = resourceHoursSchema.safeParse({ hours });
    if (!parsed.success) return setError(t('hoursInvalid'));
    for (const list of Object.values(days)) {
      const sorted = [...list].sort((a, b) => a.startTime.localeCompare(b.startTime));
      for (let i = 1; i < sorted.length; i++)
        if (!follows && sorted[i]!.startTime < sorted[i - 1]!.endTime)
          return setError(t('hoursOverlap'));
    }
    setError(null);
    try {
      await save.mutateAsync({ hours });
      toast.show(t('hoursSaved', { name: resource.name }));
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
      <Checkbox
        label={t('followsLabel')}
        hint={t('followsHint')}
        checked={follows}
        onChange={(e) => setFollows(e.target.checked)}
      />
      {!follows && (
        <ul className="flex flex-col divide-y divide-line rounded-xl border border-line">
          {[1, 2, 3, 4, 5, 6, 7].map((wd) => (
            <li key={wd} className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-start">
              <span className="w-28 shrink-0 pt-3 text-sm font-semibold">{th(String(wd))}</span>
              <div className="flex flex-1 flex-col gap-2">
                {days[wd]!.length === 0 && (
                  <span className="pt-3 text-sm text-ink-subtle">{t('off')}</span>
                )}
                {days[wd]!.map((x, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-2">
                    <label className="sr-only" htmlFor={`h-${wd}-${i}-s`}>
                      {t('from', { day: th(String(wd)) })}
                    </label>
                    <input
                      id={`h-${wd}-${i}-s`}
                      type="time"
                      value={x.startTime}
                      onChange={(e) => update(wd, i, { startTime: e.target.value })}
                      className="min-h-11 rounded-xl border border-line-strong bg-surface px-3"
                    />
                    <span aria-hidden="true">–</span>
                    <label className="sr-only" htmlFor={`h-${wd}-${i}-e`}>
                      {t('to', { day: th(String(wd)) })}
                    </label>
                    <input
                      id={`h-${wd}-${i}-e`}
                      type="time"
                      value={x.endTime}
                      onChange={(e) => update(wd, i, { endTime: e.target.value })}
                      className="min-h-11 rounded-xl border border-line-strong bg-surface px-3"
                    />
                    <Button
                      variant="ghost"
                      className="w-11 px-0 text-danger"
                      onClick={() =>
                        setDays((d) => ({ ...d, [wd]: d[wd]!.filter((_, j) => j !== i) }))
                      }
                      aria-label={t('removeInterval', { day: th(String(wd)) })}
                    >
                      <Trash2 size={15} aria-hidden="true" />
                    </Button>
                  </div>
                ))}
              </div>
              <div className="flex gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  className="min-h-11"
                  onClick={() =>
                    setDays((d) => ({
                      ...d,
                      [wd]: [
                        ...d[wd]!,
                        { startTime: d[wd]!.at(-1)?.endTime ?? '09:00', endTime: '17:00' },
                      ],
                    }))
                  }
                  aria-label={t('addInterval', { day: th(String(wd)) })}
                >
                  <Plus size={15} aria-hidden="true" />
                </Button>
                {wd === 1 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="min-h-11"
                    onClick={() =>
                      setDays((d) => ({
                        ...d,
                        2: [...d[1]!],
                        3: [...d[1]!],
                        4: [...d[1]!],
                        5: [...d[1]!],
                      }))
                    }
                  >
                    <Copy size={15} aria-hidden="true" />
                    {t('copyWeekdays')}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          {t('cancel')}
        </Button>
        <Button onClick={submit} loading={save.isPending}>
          {t('saveHours')}
        </Button>
      </div>
    </div>
  );
}

function BlackoutsPanel({
  zone,
  resources,
  editable,
}: {
  zone: string;
  resources: Resource[];
  editable: boolean;
}) {
  const t = useDT('dashboard.blackouts');
  const toast = useToast();
  const today = todayIn(zone);
  const q = useAdminQuery<ListResponse<Blackout>>(['blackouts'], '/v1/admin/blackouts', {
    from: today,
    to: addDays(today, 365),
  });
  const [form, setForm] = useState<{
    resourceId: string;
    allDay: boolean;
    startDate: string;
    startTime: string;
    endDate: string;
    endTime: string;
    reason: string;
  } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [affected, setAffected] = useState<BlackoutCreateResponse | null>(null);
  const [deleting, setDeleting] = useState<Blackout | null>(null);
  const create = useAdminMutation<Record<string, unknown>, BlackoutCreateResponse>(
    (body) => ({ path: '/v1/admin/blackouts', method: 'POST', body }),
    { invalidate: [['blackouts'], ['bookings']] },
  );
  const remove = useAdminMutation<Blackout>(
    (b) => ({ path: `/v1/admin/blackouts/${b.id}`, method: 'DELETE' }),
    { invalidate: [['blackouts']] },
  );
  const nameOf = (id: string | null) =>
    id ? (resources.find((r) => r.id === id)?.name ?? t('resource')) : t('wholeBusiness');
  const list = asItems(q.data).sort((a, b) => a.startAt.localeCompare(b.startAt));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const startAt = localToIso(form.startDate, form.allDay ? '00:00' : form.startTime, zone);
    const endAt = form.allDay
      ? localToIso(addDays(form.endDate, 1), '00:00', zone)
      : localToIso(form.endDate, form.endTime, zone);
    const body = {
      resourceId: form.resourceId || null,
      startAt,
      endAt,
      ...(form.reason.trim() ? { reason: form.reason.trim() } : {}),
    };
    const parsed = blackoutSchema.safeParse(body);
    if (!parsed.success)
      return setFormError(
        parsed.error.issues[0]?.path[0] === 'endAt' ? t('orderError') : t('invalid'),
      );
    setFormError(null);
    try {
      const res = await create.mutateAsync(body);
      setForm(null);
      toast.show(t('created'));
      if ((res?.affectedBookings?.length ?? 0) > 0) setAffected(res);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t('failed'));
    }
  };

  return (
    <Card className="self-start">
      <CardHeader
        title={t('title')}
        description={t('body')}
        action={
          editable && (
            <Button
              size="sm"
              className="min-h-11"
              onClick={() =>
                setForm({
                  resourceId: '',
                  allDay: true,
                  startDate: today,
                  startTime: '09:00',
                  endDate: today,
                  endTime: '17:00',
                  reason: '',
                })
              }
            >
              <Plus size={16} aria-hidden="true" />
              {t('add')}
            </Button>
          )
        }
      />
      {q.isPending ? (
        <Skeleton className="m-5 h-24" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState icon={CalendarOff} title={t('emptyTitle')} description={t('emptyBody')} />
      ) : (
        <ul className="divide-y divide-line">
          {list.map((b) => (
            <li key={b.id} className="flex items-start gap-3 px-5 py-3">
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-semibold">{b.resourceName ?? nameOf(b.resourceId)}</p>
                <p className="text-ink-muted">
                  {formatDateTime(b.startAt, zone)} → {formatDateTime(b.endAt, zone)}
                </p>
                {b.reason && <p className="text-ink-muted">{b.reason}</p>}
              </div>
              {editable && (
                <Button
                  variant="ghost"
                  className="w-11 px-0 text-danger"
                  onClick={() => setDeleting(b)}
                  aria-label={t('remove', { name: b.resourceName ?? nameOf(b.resourceId) })}
                >
                  <Trash2 size={15} aria-hidden="true" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={!!form}
        onClose={() => setForm(null)}
        title={t('newTitle')}
        description={t('newBody')}
      >
        {form && (
          <form noValidate onSubmit={submit} className="flex flex-col gap-4">
            {formError && (
              <Alert tone="danger" live>
                {formError}
              </Alert>
            )}
            <Select
              label={t('appliesTo')}
              value={form.resourceId}
              onChange={(e) => setForm({ ...form, resourceId: e.target.value })}
            >
              <option value="">{t('wholeBusiness')}</option>
              {resources
                .filter((r) => r.active)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
            </Select>
            <Checkbox
              label={t('allDay')}
              checked={form.allDay}
              onChange={(e) => setForm({ ...form, allDay: e.target.checked })}
            />
            <div className="grid grid-cols-2 gap-3">
              <Input
                label={t('startDate')}
                type="date"
                value={form.startDate}
                onChange={(e) =>
                  setForm({
                    ...form,
                    startDate: e.target.value,
                    endDate: form.endDate < e.target.value ? e.target.value : form.endDate,
                  })
                }
              />
              {!form.allDay && (
                <Input
                  label={t('startTime')}
                  type="time"
                  value={form.startTime}
                  onChange={(e) => setForm({ ...form, startTime: e.target.value })}
                />
              )}
              <Input
                label={t('endDate')}
                type="date"
                min={form.startDate}
                value={form.endDate}
                onChange={(e) => setForm({ ...form, endDate: e.target.value })}
              />
              {!form.allDay && (
                <Input
                  label={t('endTime')}
                  type="time"
                  value={form.endTime}
                  onChange={(e) => setForm({ ...form, endTime: e.target.value })}
                />
              )}
            </div>
            <Input
              label={t('reason')}
              optional={t('optional')}
              maxLength={200}
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              placeholder={t('reasonPlaceholder')}
            />
            <p className="text-sm text-ink-muted">{t('bookingsNote')}</p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setForm(null)}>
                {t('cancel')}
              </Button>
              <Button type="submit" loading={create.isPending}>
                {t('save')}
              </Button>
            </div>
          </form>
        )}
      </Dialog>

      <Dialog
        open={!!affected}
        onClose={() => setAffected(null)}
        title={t('affectedTitle', { count: affected?.affectedBookings?.length ?? 0 })}
        description={t('affectedBody')}
        footer={<Button onClick={() => setAffected(null)}>{t('done')}</Button>}
      >
        <ul className="flex flex-col divide-y divide-line rounded-xl border border-line">
          {(affected?.affectedBookings ?? []).map((b) => (
            <li key={b.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <TriangleAlert size={15} aria-hidden="true" className="text-warning" />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">
                  {b.guestName ?? b.guest?.name ?? b.reference ?? b.id}
                </span>
                <span className="block text-ink-muted">
                  {formatDateTime(b.start, zone)}
                  {b.serviceName ? ` · ${b.serviceName}` : ''}
                  {b.resourceName ? ` · ${b.resourceName}` : ''}
                </span>
              </span>
              {b.status && <StatusBadge status={b.status} />}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-ink-muted">{t('affectedHint')}</p>
      </Dialog>

      <Dialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={t('deleteTitle')}
        description={
          deleting
            ? `${deleting.resourceName ?? nameOf(deleting.resourceId)} · ${DateTime.fromISO(deleting.startAt).setZone(zone).toFormat('ccc d LLL')}`
            : undefined
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant="danger"
              loading={remove.isPending}
              onClick={async () => {
                if (!deleting) return;
                try {
                  await remove.mutateAsync(deleting);
                  toast.show(t('deleted'));
                } catch (e) {
                  toast.show(e instanceof Error ? e.message : t('failed'), 'error');
                }
                setDeleting(null);
              }}
            >
              {t('confirmDelete')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-muted">{t('deleteBody')}</p>
      </Dialog>
    </Card>
  );
}
