'use client';
import type { Occasion } from '@tanco/shared';
import { OccasionPicker } from '@/components/booking/OccasionPicker';
import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Footprints, PhoneCall } from 'lucide-react';
import { isApiError, newIdempotencyKey } from '@/lib/api';
import { localToIso, todayIn } from '@/lib/format';
import type { AdminBooking, DiningTable } from '@/lib/types';
import { Alert, Button, Card, CardBody, ErrorState, Input, Select, Skeleton, Textarea, cn, useToast } from '@/components/ui';
import { asItems, useAdminMutation, useAdminQuery, useTenantQuery, type ListResponse } from './hooks';
import { PageHeader } from './PageHeader';
import { useIndustry } from './universal/hooks';
import { ServiceNewBooking } from './universal/ServiceNewBooking';

type Kind = 'PHONE' | 'WALK_IN';

export function NewBookingView() {
  const tenant = useTenantQuery();
  const { isRestaurant } = useIndustry();
  if (tenant.isPending) return <Skeleton className="h-96" />;
  if (tenant.isError) return <ErrorState error={tenant.error} onRetry={() => tenant.refetch()} />;
  if (!isRestaurant) return <ServiceNewBooking zone={tenant.data.timeZone} />;
  return <NewBookingForm zone={tenant.data.timeZone} />;
}

function NewBookingForm({ zone }: { zone: string }) {
  const t = useTranslations('dashboard.newBooking');
  const router = useRouter();
  const toast = useToast();
  const [kind, setKind] = useState<Kind>('PHONE');
  const [v, setV] = useState({ date: todayIn(zone), time: '19:00', partySize: 2, tableId: '', name: '', phone: '', email: '', note: '' });
  const [occasion, setOccasion] = useState<Occasion | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const lastAttempt = useRef<{ body: string; key: string } | null>(null);
  const tables = useAdminQuery<ListResponse<DiningTable>>(['tables'], '/v1/admin/tables');
  const tableList = asItems(tables.data).filter((x) => x.active !== false);

  const create = useAdminMutation<{ body: Record<string, unknown>; key: string }, AdminBooking>(({ body, key }) => ({ path: '/v1/admin/bookings', method: 'POST', body, idempotencyKey: key }));

  const set = (k: keyof typeof v, val: string | number) => {
    setV((s) => ({ ...s, [k]: val }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: '' }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!v.name.trim()) errs.name = t('errors.name');
    if (kind === 'PHONE' && !v.time) errs.time = t('errors.time');
    if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) errs.email = t('errors.email');
    if (v.partySize < 1) errs.partySize = t('errors.party');
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setFormError(null);
    try {
      const body = {
        source: kind,
        partySize: v.partySize,
        ...(kind === 'PHONE' ? { start: localToIso(v.date, v.time, zone) } : {}),
        ...(v.tableId ? { tableId: v.tableId } : {}),
        guest: { name: v.name.trim(), ...(v.email ? { email: v.email.trim() } : {}), ...(v.phone ? { phone: v.phone.trim() } : {}) },
        ...(v.note.trim() ? { note: v.note.trim() } : {}),
        ...(occasion ? { occasion } : {}),
      };
      // Same body retried (e.g. after a network blip) reuses its Idempotency-Key; a changed body gets a new one.
      const json = JSON.stringify(body);
      if (lastAttempt.current?.body !== json) lastAttempt.current = { body: json, key: newIdempotencyKey() };
      await create.mutateAsync({ body, key: lastAttempt.current.key });
      toast.show(kind === 'WALK_IN' ? t('seated', { name: v.name }) : t('created', { name: v.name }));
      router.push(kind === 'PHONE' && v.date !== todayIn(zone) ? `/dashboard?date=${v.date}` : '/dashboard');
    } catch (err) {
      if (isApiError(err, 'SLOT_UNAVAILABLE')) setFormError(t('errors.slot'));
      else if (isApiError(err, 'VALIDATION_ERROR')) {
        const fe = err.fieldErrors();
        setErrors({ name: fe['guest.name'] ?? '', email: fe['guest.email'] ?? '', phone: fe['guest.phone'] ?? '', partySize: fe.partySize ?? '' });
        setFormError(t('errors.fix'));
      } else setFormError(err instanceof Error ? err.message : t('errors.generic'));
    }
  };

  const kinds: { id: Kind; icon: typeof PhoneCall; title: string; body: string }[] = [
    { id: 'PHONE', icon: PhoneCall, title: t('phoneTitle'), body: t('phoneBody') },
    { id: 'WALK_IN', icon: Footprints, title: t('walkInTitle'), body: t('walkInBody') },
  ];

  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      <form noValidate onSubmit={submit} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex flex-col gap-6">
          <fieldset>
            <legend className="mb-3 text-sm font-semibold">{t('type')}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {kinds.map(({ id, icon: Icon, title, body }) => (
                <label
                  key={id}
                  className={cn(
                    'flex cursor-pointer items-start gap-3 rounded-2xl border-2 bg-surface p-4 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-focus',
                    kind === id ? 'border-brand bg-brand-soft/40' : 'border-line hover:border-line-strong',
                  )}
                >
                  <input type="radio" name="kind" value={id} checked={kind === id} onChange={() => setKind(id)} className="sr-only" />
                  <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', kind === id ? 'bg-brand text-white' : 'bg-surface-muted text-ink-muted')}>
                    <Icon size={18} aria-hidden="true" />
                  </span>
                  <span>
                    <span className="block font-semibold">{title}</span>
                    <span className="block text-sm text-ink-muted">{body}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <Card>
            <CardBody className="grid gap-4 sm:grid-cols-2">
              {kind === 'PHONE' && (
                <>
                  <Input label={t('date')} type="date" value={v.date} onChange={(e) => set('date', e.target.value)} />
                  <Input label={t('time')} type="time" step={900} value={v.time} onChange={(e) => set('time', e.target.value)} error={errors.time || undefined} />
                </>
              )}
              <Input label={t('party')} type="number" min={1} max={50} inputMode="numeric" value={v.partySize} onChange={(e) => set('partySize', Math.max(0, Number(e.target.value) || 0))} error={errors.partySize || undefined} hint={t('partyHint')} />
              <Select label={t('table')} value={v.tableId} onChange={(e) => set('tableId', e.target.value)} hint={t('tableHint')}>
                <option value="">{t('autoAssign')}</option>
                {tableList.map((tb) => (
                  <option key={tb.id} value={tb.id}>
                    {tb.name} · {tb.areaName} ({tb.minSeats}–{tb.maxSeats})
                  </option>
                ))}
              </Select>
            </CardBody>
          </Card>

          <Card>
            <CardBody className="grid gap-4 sm:grid-cols-2">
              <Input label={t('name')} autoComplete="off" value={v.name} onChange={(e) => set('name', e.target.value)} error={errors.name || undefined} wrapperClassName="sm:col-span-2" />
              <Input label={t('phone')} type="tel" optional={t('optional')} value={v.phone} onChange={(e) => set('phone', e.target.value)} error={errors.phone || undefined} />
              <Input label={t('email')} type="email" optional={t('optional')} value={v.email} onChange={(e) => set('email', e.target.value)} error={errors.email || undefined} />
              <div className="sm:col-span-2">
                <OccasionPicker value={occasion} onChange={setOccasion} />
              </div>
              <Textarea label={t('note')} optional={t('optional')} value={v.note} onChange={(e) => set('note', e.target.value)} wrapperClassName="sm:col-span-2" maxLength={500} />
            </CardBody>
          </Card>
        </div>

        <aside className="lg:sticky lg:top-24 lg:self-start">
          <Card>
            <CardBody className="flex flex-col gap-4">
              <p className="text-sm text-ink-muted">{kind === 'WALK_IN' ? t('walkInSummary') : t('phoneSummary')}</p>
              {formError && (
                <Alert tone="danger" live reveal>
                  {formError}
                </Alert>
              )}
              <Button type="submit" size="lg" block loading={create.isPending}>
                {kind === 'WALK_IN' ? t('submitWalkIn') : t('submitPhone')}
              </Button>
              <Button variant="ghost" block onClick={() => router.back()}>
                {t('cancel')}
              </Button>
            </CardBody>
          </Card>
        </aside>
      </form>
    </>
  );
}
