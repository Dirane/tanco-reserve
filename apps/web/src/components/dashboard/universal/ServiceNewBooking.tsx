'use client';
import { offersOccasions, type Occasion } from '@tanco/shared';
import { OccasionPicker } from '@/components/booking/OccasionPicker';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { DateTime } from 'luxon';
import { useQuery } from '@tanstack/react-query';
import { adminServiceBookingSchema, validateCustomFields, type IntakeField } from '@tanco/shared';
import { apiFetch, isApiError, newIdempotencyKey } from '@/lib/api';
import { addDays, formatMoney, localToIso, todayIn } from '@/lib/format';
import type { AdminSession, Service, UniversalBooking } from '@/lib/types-admin';
import { Alert, Button, Card, CardBody, CardHeader, Checkbox, EmptyState, Input, Select, Skeleton, Textarea, cn, useToast } from '@/components/ui';
import { asItems, useAdminMutation, useAdminQuery, type ListResponse } from '../hooks';
import { PageHeader } from '../PageHeader';
import { useResources, useServices, useTenant } from './hooks';
import { useDT } from './i18n';
import { previewQuote, draftFromService } from './service-form';

interface PublicSlot {
  start: string;
  end: string;
  label_local: string;
  local_time: string;
  remaining?: number;
}

/** Number of nights between two local dates (0 when out of order). */
export function nightsBetween(checkIn: string, checkOut: string): number {
  const n = Math.round(DateTime.fromISO(checkOut).diff(DateTime.fromISO(checkIn), 'days').days);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Duration choices for a rental: multiples of the minimum up to the maximum (max 24 options). */
export function rentalDurations(min: number, max: number | null): number[] {
  const top = Math.max(min, max ?? min * 8);
  const out: number[] = [];
  for (let d = min; d <= top && out.length < 24; d += min) out.push(d);
  return out;
}

export function ServiceNewBooking({ zone }: { zone: string }) {
  const t = useDT('dashboard.serviceNew');
  const tm = useDT('dashboard.models');
  const services = useServices();
  const active = services.items.filter((s) => s.active);
  const [serviceId, setServiceId] = useState('');
  const service = active.find((s) => s.id === serviceId) ?? null;

  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      {services.isPending ? (
        <Skeleton className="h-64" />
      ) : active.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong bg-surface">
          <EmptyState title={t('noServicesTitle')} description={t('noServicesBody')} />
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          <Card>
            <CardBody>
              <Select label={t('service')} value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
                <option value="">{t('chooseService')}</option>
                {active.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {tm(`${s.model}.short`)}
                  </option>
                ))}
              </Select>
            </CardBody>
          </Card>
          {service && <BookingForm key={service.id} service={service} zone={zone} />}
        </div>
      )}
    </>
  );
}

function BookingForm({ service: s, zone }: { service: Service; zone: string }) {
  const t = useDT('dashboard.serviceNew');
  const router = useRouter();
  const toast = useToast();
  const tenant = useTenant();
  const resources = useResources();
  const today = todayIn(zone);
  const [date, setDate] = useState(today);
  const [time, setTime] = useState('');
  const [manual, setManual] = useState(false);
  const [resourceId, setResourceId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [duration, setDuration] = useState(s.durationMinutes);
  const [sessionId, setSessionId] = useState('');
  const [checkIn, setCheckIn] = useState(today);
  const [checkOut, setCheckOut] = useState(addDays(today, 1));
  const [custom, setCustom] = useState<Record<string, string | number | boolean>>({});
  const [guest, setGuest] = useState({ name: '', email: '', phone: '' });
  const [note, setNote] = useState('');
  const [occasion, setOccasion] = useState<Occasion | null>(null);
  const [source, setSource] = useState<'PHONE' | 'WALK_IN' | 'STAFF'>('PHONE');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const lastAttempt = useRef<{ body: string; key: string } | null>(null);

  const links = s.links ?? s.resources ?? [];
  const staff = resources.items.filter((r) => r.active && links.some((l) => l.resourceId === r.id) && (r.type === 'STAFF' || s.model === 'TIME_SLOT'));
  const slug = tenant.data?.slug;
  const slotsEnabled = (s.model === 'TIME_SLOT' || s.model === 'RESOURCE_WINDOW') && !!slug;
  const slots = useQuery<{ slots: PublicSlot[]; reason: string | null }>({
    queryKey: ['staff-slots', slug, s.id, date, quantity, resourceId, duration],
    queryFn: ({ signal }) =>
      apiFetch(`/v1/public/services/${s.id}/availability`, {
        query: { tenant: slug, date, quantity, resource_id: resourceId || undefined, duration_minutes: s.model === 'RESOURCE_WINDOW' ? duration : undefined },
        signal,
      }),
    enabled: slotsEnabled,
    retry: false,
  });
  const sessions = useAdminQuery<ListResponse<AdminSession>>(['sessions', 'new', s.id, date], '/v1/admin/sessions', { from: date, to: addDays(date, 13), serviceId: s.id }, { enabled: s.model === 'CAPACITY_SESSION' });
  const sessionList = asItems(sessions.data).filter((x) => x.status !== 'CANCELLED' && x.serviceId === s.id);

  const nights = nightsBetween(checkIn, checkOut);
  const quote = useMemo(
    () => previewQuote(draftFromService(s), { quantity, durationMinutes: duration, nights: Math.max(1, nights) }),
    [s, quantity, duration, nights],
  );
  const create = useAdminMutation<{ body: Record<string, unknown>; key: string }, UniversalBooking>(({ body, key }) => ({ path: '/v1/admin/bookings', method: 'POST', body, idempotencyKey: key }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const body: Record<string, unknown> = {
      serviceId: s.id,
      quantity,
      source,
      guest: { name: guest.name.trim(), ...(guest.email.trim() ? { email: guest.email.trim() } : {}), ...(guest.phone.trim() ? { phone: guest.phone.trim() } : {}) },
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(occasion && offersOccasions(tenant.data?.industry) ? { occasion } : {}),
    };
    if (s.model === 'TIME_SLOT' || s.model === 'RESOURCE_WINDOW') {
      if (!time) errs.time = t('errors.time');
      else body.start = localToIso(date, time, zone);
      if (resourceId) body.resourceId = resourceId;
      if (s.model === 'RESOURCE_WINDOW') body.durationMinutes = duration;
    } else if (s.model === 'CAPACITY_SESSION') {
      if (!sessionId) errs.session = t('errors.session');
      else body.sessionId = sessionId;
    } else {
      if (nights < 1) errs.checkOut = t('errors.stayOrder');
      else if (nights < s.minNights || nights > s.maxNights) errs.checkOut = t('errors.nights', { min: s.minNights, max: s.maxNights });
      body.checkIn = checkIn;
      body.checkOut = checkOut;
    }
    if (!guest.name.trim()) errs.name = t('errors.name');
    if (guest.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guest.email.trim())) errs.email = t('errors.email');
    const intake = validateCustomFields(s.intakeFields ?? [], custom);
    for (const i of intake.issues) errs[i.path] = i.message;
    if (Object.keys(intake.values).length) body.customFields = intake.values;
    const parsed = adminServiceBookingSchema.safeParse(body);
    if (!parsed.success && Object.keys(errs).length === 0) for (const i of parsed.error.issues) errs[i.path.join('.')] ??= i.message;
    setErrors(errs);
    if (Object.keys(errs).length) {
      setFormError(t('errors.fix'));
      return;
    }
    setFormError(null);
    try {
      const json = JSON.stringify(body);
      if (lastAttempt.current?.body !== json) lastAttempt.current = { body: json, key: newIdempotencyKey() };
      const res = await create.mutateAsync({ body, key: lastAttempt.current.key });
      toast.show(res?.status === 'PENDING_APPROVAL' ? t('createdPending', { name: guest.name.trim() }) : t('created', { name: guest.name.trim() }));
      const day = s.model === 'NIGHTLY_STAY' ? checkIn : s.model === 'CAPACITY_SESSION' ? (sessionList.find((x) => x.id === sessionId)?.startAt ? DateTime.fromISO(sessionList.find((x) => x.id === sessionId)!.startAt).setZone(zone).toISODate()! : today) : date;
      router.push(day !== today ? `/dashboard?date=${day}` : '/dashboard');
    } catch (err) {
      if (isApiError(err, 'SLOT_UNAVAILABLE')) setFormError(t('errors.slot'));
      else if (isApiError(err, 'POLICY_VIOLATION')) setFormError(err.message);
      else if (isApiError(err, 'VALIDATION_ERROR')) {
        const fe = err.fieldErrors();
        setErrors({ ...fe, name: fe['guest.name'] ?? '', email: fe['guest.email'] ?? '', phone: fe['guest.phone'] ?? '' });
        setFormError(t('errors.fix'));
      } else setFormError(err instanceof Error ? err.message : t('errors.generic'));
    }
  };

  const qtyLabel = s.model === 'NIGHTLY_STAY' ? t('rooms') : s.model === 'RESOURCE_WINDOW' ? t('units') : s.model === 'CAPACITY_SESSION' ? t('seats') : t('people');

  return (
    <form noValidate onSubmit={submit} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="flex flex-col gap-6">
        {formError && (
          <Alert tone="danger" live reveal>
            {formError}
          </Alert>
        )}
        <Card>
          <CardHeader title={t('whenTitle')} description={s.requiresApproval ? t('approvalNote') : undefined} />
          <CardBody className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {s.model !== 'NIGHTLY_STAY' && s.model !== 'CAPACITY_SESSION' && (
                <Input label={t('date')} type="date" value={date} onChange={(e) => { setDate(e.target.value); setTime(''); }} />
              )}
              {s.model === 'CAPACITY_SESSION' && <Input label={t('weekFrom')} type="date" value={date} onChange={(e) => { setDate(e.target.value); setSessionId(''); }} />}
              {s.model === 'NIGHTLY_STAY' && (
                <>
                  <Input label={t('checkIn')} type="date" value={checkIn} onChange={(e) => { setCheckIn(e.target.value); if (checkOut <= e.target.value) setCheckOut(addDays(e.target.value, 1)); }} />
                  <Input label={t('checkOut')} type="date" min={addDays(checkIn, 1)} value={checkOut} onChange={(e) => setCheckOut(e.target.value)} error={errors.checkOut} hint={nights ? t('nightsCount', { count: nights }) : undefined} />
                </>
              )}
              <Input label={qtyLabel} type="number" min={1} max={s.maxQuantity} value={quantity} onChange={(e) => setQuantity(Math.max(1, Math.min(s.maxQuantity || 500, Number(e.target.value) || 1)))} hint={t('maxQty', { max: s.maxQuantity })} />
              {s.model === 'RESOURCE_WINDOW' && (
                <Select label={t('duration')} value={duration} onChange={(e) => { setDuration(Number(e.target.value)); setTime(''); }}>
                  {rentalDurations(s.durationMinutes, s.maxDurationMinutes).map((d) => (
                    <option key={d} value={d}>
                      {d % 60 === 0 ? t('hoursN', { n: d / 60 }) : t('minutesN', { n: d })}
                    </option>
                  ))}
                </Select>
              )}
              {s.model === 'TIME_SLOT' && staff.length > 0 && (
                <Select label={t('staff')} value={resourceId} onChange={(e) => { setResourceId(e.target.value); setTime(''); }} hint={t('staffHint')}>
                  <option value="">{t('anyStaff')}</option>
                  {staff.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </Select>
              )}
            </div>

            {(s.model === 'TIME_SLOT' || s.model === 'RESOURCE_WINDOW') && (
              <fieldset>
                <legend className="mb-2 text-sm font-medium">{t('slots')}</legend>
                {errors.time && (
                  <p role="alert" className="mb-2 text-[13px] font-medium text-danger">
                    {errors.time}
                  </p>
                )}
                {slots.isPending && slotsEnabled ? (
                  <Skeleton className="h-24" />
                ) : slots.isError || !slotsEnabled ? (
                  <p className="text-sm text-ink-muted">{t('slotsUnavailable')}</p>
                ) : (slots.data?.slots ?? []).length === 0 ? (
                  <p className="text-sm text-ink-muted">{t('noSlots')}</p>
                ) : (
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
                    {slots.data!.slots.map((sl) => (
                      <button
                        key={sl.start}
                        type="button"
                        aria-pressed={!manual && time === sl.local_time}
                        onClick={() => { setManual(false); setTime(sl.local_time); }}
                        className={cn('min-h-11 rounded-xl border text-sm font-semibold', !manual && time === sl.local_time ? 'border-brand bg-brand text-brand-ink' : 'border-line-strong bg-surface hover:border-brand')}
                      >
                        {sl.label_local}
                      </button>
                    ))}
                  </div>
                )}
                <div className="mt-3 flex flex-wrap items-end gap-3">
                  <Checkbox label={t('otherTime')} checked={manual} onChange={(e) => { setManual(e.target.checked); if (e.target.checked && !time) setTime('09:00'); }} />
                  {manual && <Input label={t('time')} type="time" step={300} value={time} onChange={(e) => setTime(e.target.value)} wrapperClassName="w-40" hint={t('overrideHint')} />}
                </div>
              </fieldset>
            )}

            {s.model === 'CAPACITY_SESSION' && (
              <fieldset>
                <legend className="mb-2 text-sm font-medium">{t('sessions')}</legend>
                {errors.session && (
                  <p role="alert" className="mb-2 text-[13px] font-medium text-danger">
                    {errors.session}
                  </p>
                )}
                {sessions.isPending ? (
                  <Skeleton className="h-24" />
                ) : sessionList.length === 0 ? (
                  <p className="text-sm text-ink-muted">{t('noSessions')}</p>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {sessionList.map((x) => {
                      const left = Math.max(0, x.capacity - (x.booked ?? 0));
                      return (
                        <button
                          key={x.id}
                          type="button"
                          aria-pressed={sessionId === x.id}
                          disabled={left < quantity}
                          onClick={() => setSessionId(x.id)}
                          className={cn('flex min-h-14 flex-col items-start justify-center rounded-xl border px-3 text-left text-sm disabled:opacity-50', sessionId === x.id ? 'border-brand bg-brand-soft' : 'border-line-strong bg-surface hover:border-brand')}
                        >
                          <span className="font-semibold">{DateTime.fromISO(x.startAt).setZone(zone).toFormat('ccc d LLL · h:mm a')}</span>
                          <span className="text-ink-muted">
                            {t('seatsLeft', { count: left })}
                            {x.resourceName ? ` · ${x.resourceName}` : ''}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </fieldset>
            )}
          </CardBody>
        </Card>

        {(s.intakeFields ?? []).length > 0 && (
          <Card>
            <CardHeader title={t('intakeTitle')} />
            <CardBody className="grid gap-4 sm:grid-cols-2">
              {s.intakeFields.map((f) => (
                <IntakeInput key={f.key} field={f} value={custom[f.key]} error={errors[`custom_fields.${f.key}`]} onChange={(v) => setCustom((c) => ({ ...c, [f.key]: v }))} />
              ))}
            </CardBody>
          </Card>
        )}

        <Card>
          <CardHeader title={t('customerTitle')} />
          <CardBody className="grid gap-4 sm:grid-cols-2">
            <Input label={t('name')} autoComplete="off" value={guest.name} onChange={(e) => setGuest({ ...guest, name: e.target.value })} error={errors.name || undefined} />
            <Input label={t('phone')} type="tel" autoComplete="off" value={guest.phone} onChange={(e) => setGuest({ ...guest, phone: e.target.value })} error={errors.phone || undefined} optional={t('optional')} />
            <Input label={t('email')} type="email" autoComplete="off" value={guest.email} onChange={(e) => setGuest({ ...guest, email: e.target.value })} error={errors.email || undefined} optional={t('optional')} hint={t('emailHint')} />
            <Select label={t('source')} value={source} onChange={(e) => setSource(e.target.value as typeof source)}>
              <option value="PHONE">{t('sources.PHONE')}</option>
              <option value="WALK_IN">{t('sources.WALK_IN')}</option>
              <option value="STAFF">{t('sources.STAFF')}</option>
            </Select>
            {offersOccasions(tenant.data?.industry) && (
              <div className="sm:col-span-2">
                <OccasionPicker value={occasion} onChange={setOccasion} />
              </div>
            )}
            <Textarea wrapperClassName="sm:col-span-2" label={t('note')} optional={t('optional')} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </CardBody>
        </Card>
      </div>

      <aside className="flex flex-col gap-4 lg:sticky lg:top-24 lg:self-start">
        <Card>
          <CardHeader title={t('summary')} />
          <CardBody className="flex flex-col gap-2 text-sm">
            <p className="font-semibold">{s.name}</p>
            {quote && (
              <dl className="flex flex-col gap-1" aria-live="polite">
                <div className="flex justify-between">
                  <dt className="text-ink-muted">{t('total')}</dt>
                  <dd className="tabular font-semibold">{formatMoney(quote.total_minor, quote.currency)}</dd>
                </div>
                {quote.due_now_minor > 0 && (
                  <div className="flex justify-between">
                    <dt className="text-ink-muted">{t('dueOnline')}</dt>
                    <dd className="tabular">{formatMoney(quote.due_now_minor, quote.currency)}</dd>
                  </div>
                )}
              </dl>
            )}
            {s.model === 'NIGHTLY_STAY' && <p className="text-xs text-ink-muted">{t('ratesNote')}</p>}
            {quote && quote.due_now_minor > 0 && <p className="text-xs text-ink-muted">{t('paymentNote')}</p>}
            <Button type="submit" size="lg" block loading={create.isPending} className="mt-2">
              {t('submit')}
            </Button>
          </CardBody>
        </Card>
      </aside>
    </form>
  );
}

export function IntakeInput({ field: f, value, error, onChange }: { field: IntakeField; value: string | number | boolean | undefined; error?: string; onChange: (v: string | number | boolean) => void }) {
  const t = useDT('dashboard.serviceNew');
  const label = f.label;
  const optional = f.required ? undefined : t('optional');
  switch (f.type) {
    case 'checkbox':
      return <Checkbox label={f.required ? `${label} *` : label} hint={f.help} checked={value === true} onChange={(e) => onChange(e.target.checked)} error={error} />;
    case 'select':
      return (
        <Select label={label} optional={optional} hint={f.help} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} error={error}>
          <option value="">{t('choose')}</option>
          {(f.options ?? []).map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </Select>
      );
    case 'textarea':
      return <Textarea wrapperClassName="sm:col-span-2" label={label} optional={optional} hint={f.help} value={String(value ?? '')} maxLength={1000} onChange={(e) => onChange(e.target.value)} error={error} />;
    case 'number':
      return <Input label={label} optional={optional} hint={f.help} type="number" value={value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} error={error} />;
    case 'date':
      return <Input label={label} optional={optional} hint={f.help} type="date" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} error={error} />;
    default:
      return <Input label={label} optional={optional} hint={f.help} value={String(value ?? '')} maxLength={200} onChange={(e) => onChange(e.target.value)} error={error} />;
  }
}
