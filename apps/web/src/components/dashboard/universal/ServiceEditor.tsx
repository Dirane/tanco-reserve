'use client';
import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, BedDouble, CalendarClock, Bike, Plus, Save, Users } from 'lucide-react';
import { PAYMENT_MODES, PRICE_UNITS, RESOURCE_TYPES, SERVICE_MODELS, type ServiceModel } from '@tanco/shared';
import { isApiError } from '@/lib/api';
import { canManage, useAuth } from '@/lib/auth';
import { formatMoney } from '@/lib/format';
import type { Service, ServiceLink } from '@/lib/types-admin';
import { Alert, Badge, Button, Card, CardBody, Checkbox, ErrorState, Input, LinkButton, Select, Skeleton, Textarea, cn, useToast } from '@/components/ui';
import { useAdminMutation, useAdminQuery } from '../hooks';
import { PageHeader } from '../PageHeader';
import { useResources, useTenant } from './hooks';
import { useDT } from './i18n';
import { IntakeBuilder } from './IntakeBuilder';
import {
  SERVICE_TABS,
  defaultDraft,
  draftFromService,
  draftToPayload,
  errorTabs,
  issuesToErrors,
  previewQuote,
  suggestedRoles,
  validateDraft,
  type FieldErrors,
  type ServiceDraft,
  type ServiceTab,
} from './service-form';

export const MODEL_ICONS: Record<ServiceModel, typeof Users> = {
  TIME_SLOT: CalendarClock,
  CAPACITY_SESSION: Users,
  RESOURCE_WINDOW: Bike,
  NIGHTLY_STAY: BedDouble,
};

const SLOT_INTERVALS = [5, 10, 15, 20, 30, 60, 120];

export function ServiceEditor({ serviceId }: { serviceId?: string }) {
  const tenant = useTenant();
  const rules = useAdminQuery<{ currency?: string }>(['booking-rules'], '/v1/admin/booking-rules', undefined, { enabled: !serviceId });
  const q = useAdminQuery<Service>(['services', serviceId], `/v1/admin/services/${serviceId}`, undefined, { enabled: !!serviceId });
  if (tenant.isPending || (serviceId && q.isPending)) return <Skeleton className="h-96" />;
  if (tenant.isError) return <ErrorState error={tenant.error} onRetry={() => tenant.refetch()} />;
  if (serviceId && q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const currency = tenant.data?.currency ?? rules.data?.currency ?? 'USD';
  if (serviceId && q.data) return <EditorForm key={`${q.data.id}-${q.data.revision ?? ''}`} service={q.data} initial={draftFromService(q.data)} />;
  return <CreateFlow currency={currency} />;
}

function CreateFlow({ currency }: { currency: string }) {
  const t = useDT('dashboard.serviceEditor');
  const tm = useDT('dashboard.models');
  const [model, setModel] = useState<ServiceModel | null>(null);
  if (model) return <EditorForm initial={defaultDraft(model, currency)} onChangeModel={() => setModel(null)} />;
  return (
    <>
      <PageHeader title={t('newTitle')} description={t('pickModel')} actions={<BackLink />} />
      <fieldset>
        <legend className="mb-3 text-sm font-semibold">{t('modelLegend')}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {SERVICE_MODELS.map((m) => {
            const Icon = MODEL_ICONS[m];
            return (
              <button
                key={m}
                type="button"
                onClick={() => setModel(m)}
                className="flex min-h-24 items-start gap-4 rounded-2xl border-2 border-line bg-surface p-5 text-left hover:border-brand hover:bg-brand-soft/30"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
                  <Icon size={20} aria-hidden="true" />
                </span>
                <span>
                  <span className="block font-semibold">{tm(`${m}.title`)}</span>
                  <span className="mt-0.5 block text-sm text-ink-muted">{tm(`${m}.body`)}</span>
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>
    </>
  );
}

function BackLink() {
  const t = useDT('dashboard.serviceEditor');
  return (
    <LinkButton href="/dashboard/services" variant="ghost">
      <ArrowLeft size={16} aria-hidden="true" />
      {t('back')}
    </LinkButton>
  );
}

function EditorForm({ service, initial, onChangeModel }: { service?: Service; initial: ServiceDraft; onChangeModel?: () => void }) {
  const t = useDT('dashboard.serviceEditor');
  const tm = useDT('dashboard.models');
  const router = useRouter();
  const toast = useToast();
  const { role } = useAuth();
  const editable = canManage(role);
  const [d, setD] = useState<ServiceDraft>(initial);
  const [tab, setTab] = useState<ServiceTab>('general');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const mode = service ? 'patch' : 'create';

  const create = useAdminMutation<Record<string, unknown>, Service>((body) => ({ path: '/v1/admin/services', method: 'POST', body }), { invalidate: [['services']] });
  const patch = useAdminMutation<Record<string, unknown>, Service>((body) => ({ path: `/v1/admin/services/${service?.id}`, method: 'PATCH', body }), { invalidate: [['services']] });
  const putLinks = useAdminMutation<{ id: string; links: ServiceLink[] }>(({ id, links }) => ({ path: `/v1/admin/services/${id}/resources`, method: 'PUT', body: { links } }), { invalidate: [['services']] });

  const set = <K extends keyof ServiceDraft>(k: K, v: ServiceDraft[K]) => {
    setD((s) => ({ ...s, [k]: v }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
  };
  const badTabs = errorTabs(errors);

  const save = async () => {
    setFormError(null);
    const errs = validateDraft(d, mode);
    setErrors(errs);
    if (Object.keys(errs).length) {
      const first = SERVICE_TABS.find((x) => errorTabs(errs).has(x));
      if (first) setTab(first);
      setFormError(t('fixErrors'));
      return;
    }
    setSaving(true);
    try {
      const body = draftToPayload(d, mode);
      const saved = service ? await patch.mutateAsync(body) : await create.mutateAsync(body);
      const id = saved?.id ?? service?.id;
      const before = JSON.stringify(initial.links);
      if (id && (JSON.stringify(d.links) !== before || !service)) {
        if (d.links.length || service) await putLinks.mutateAsync({ id, links: d.links.map((l) => ({ resourceId: l.resourceId, role: l.role })) });
      }
      toast.show(service ? t('saved', { name: d.name }) : t('created', { name: d.name }));
      if (!service && id) router.replace(`/dashboard/services/${id}`);
    } catch (e) {
      if (isApiError(e, 'VALIDATION_ERROR')) {
        const fe = issuesToErrors(Object.entries(e.fieldErrors()).map(([path, message]) => ({ path, message })));
        setErrors(fe);
        const first = SERVICE_TABS.find((x) => errorTabs(fe).has(x));
        if (first) setTab(first);
        setFormError(t('fixErrors'));
      } else setFormError(e instanceof Error ? e.message : t('failed'));
    } finally {
      setSaving(false);
    }
  };

  const onTabKey = (e: KeyboardEvent) => {
    const i = SERVICE_TABS.indexOf(tab);
    let next: ServiceTab | null = null;
    if (e.key === 'ArrowRight') next = SERVICE_TABS[(i + 1) % SERVICE_TABS.length]!;
    if (e.key === 'ArrowLeft') next = SERVICE_TABS[(i - 1 + SERVICE_TABS.length) % SERVICE_TABS.length]!;
    if (e.key === 'Home') next = SERVICE_TABS[0];
    if (e.key === 'End') next = SERVICE_TABS[SERVICE_TABS.length - 1]!;
    if (next) {
      e.preventDefault();
      setTab(next);
      tabRefs.current[next]?.focus();
    }
  };

  const Icon = MODEL_ICONS[d.model];
  return (
    <>
      <PageHeader
        title={service ? service.name : t('newTitle')}
        description={
          <span className="inline-flex items-center gap-2">
            <Icon size={16} aria-hidden="true" />
            {tm(`${d.model}.title`)}
            {service && !service.active && <Badge tone="warning">{t('inactive')}</Badge>}
          </span>
        }
        actions={<BackLink />}
      />
      {formError && (
        <Alert tone="danger" live className="mb-4">
          {formError}
        </Alert>
      )}
      <div role="tablist" aria-label={t('tabsLabel')} className="mb-4 flex gap-1 overflow-x-auto rounded-xl bg-surface-muted p-1" onKeyDown={onTabKey}>
        {SERVICE_TABS.map((x) => (
          <button
            key={x}
            ref={(el) => {
              tabRefs.current[x] = el;
            }}
            id={`tab-${x}`}
            role="tab"
            type="button"
            aria-selected={tab === x}
            aria-controls={`panel-${x}`}
            tabIndex={tab === x ? 0 : -1}
            onClick={() => setTab(x)}
            className={cn('flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-4 text-sm font-medium', tab === x ? 'bg-surface shadow-sm' : 'text-ink-muted hover:text-ink')}
          >
            {t(`tabs.${x}`)}
            {badTabs.has(x) && (
              <span className="rounded-full bg-danger px-1.5 text-[11px] font-bold text-white">
                !<span className="sr-only"> {t('tabHasErrors')}</span>
              </span>
            )}
          </button>
        ))}
      </div>
      <Card>
        <CardBody>
          <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`}>
          <fieldset disabled={!editable} className="min-w-0">
            {tab === 'general' && <GeneralTab d={d} set={set} errors={errors} onChangeModel={service ? undefined : onChangeModel} />}
            {tab === 'availability' && <AvailabilityTab d={d} set={set} errors={errors} />}
            {tab === 'pricing' && <PricingTab d={d} set={set} errors={errors} />}
            {tab === 'resources' && <ResourcesTab d={d} set={set} errors={errors} />}
            {tab === 'forms' && <IntakeBuilder value={d.intakeFields} onChange={(v) => set('intakeFields', v)} error={errors.intakeFields} disabled={!editable} />}
            {tab === 'policies' && <PoliciesTab d={d} set={set} errors={errors} isEdit={!!service} />}
          </fieldset>
          </div>
        </CardBody>
      </Card>
      {editable && (
        <div className="sticky bottom-0 z-10 -mx-4 mt-4 flex justify-end gap-2 border-t border-line bg-canvas/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border">
          <Button size="lg" onClick={save} loading={saving}>
            {!saving && <Save size={16} aria-hidden="true" />}
            {service ? t('save') : t('create')}
          </Button>
        </div>
      )}
    </>
  );
}

type TabProps = { d: ServiceDraft; set: <K extends keyof ServiceDraft>(k: K, v: ServiceDraft[K]) => void; errors: FieldErrors };

function Grid({ children }: { children: ReactNode }) {
  return <div className="grid gap-4 sm:grid-cols-2">{children}</div>;
}

function NumberInput({ label, value, onChange, error, hint, min = 0, max, suffix, nullable }: { label: string; value: number | null; onChange: (v: number | null) => void; error?: string; hint?: string; min?: number; max?: number; suffix?: string; nullable?: boolean }) {
  return (
    <Input
      label={suffix ? `${label} (${suffix})` : label}
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value === '' ? (nullable ? null : 0) : Math.trunc(Number(e.target.value)))}
      error={error}
      hint={hint}
    />
  );
}

function GeneralTab({ d, set, errors, onChangeModel }: TabProps & { onChangeModel?: () => void }) {
  const t = useDT('dashboard.serviceEditor');
  const tm = useDT('dashboard.models');
  return (
    <div className="flex flex-col gap-4">
      <Grid>
        <Input label={t('name')} value={d.name} maxLength={120} onChange={(e) => set('name', e.target.value)} error={errors.name} required />
        <Input label={t('category')} optional={t('optional')} hint={t('categoryHint')} value={d.category} maxLength={60} onChange={(e) => set('category', e.target.value)} error={errors.category} />
      </Grid>
      <Textarea label={t('description')} optional={t('optional')} rows={4} maxLength={2000} value={d.description} onChange={(e) => set('description', e.target.value)} error={errors.description} />
      <Grid>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t('model')}</span>
          <p className="flex min-h-11 items-center gap-2 rounded-xl border border-line bg-surface-muted px-3.5 text-[15px]">
            {tm(`${d.model}.title`)}
            {onChangeModel && (
              <button type="button" onClick={onChangeModel} className="ml-auto min-h-9 text-sm font-medium text-brand underline-offset-2 hover:underline">
                {t('changeModel')}
              </button>
            )}
          </p>
          <p className="text-[13px] text-ink-muted">{t('modelLocked')}</p>
        </div>
        <Select label={t('fulfillment')} value={d.fulfillment} onChange={(e) => set('fulfillment', e.target.value as ServiceDraft['fulfillment'])}>
          <option value="IN_PERSON">{t('inPerson')}</option>
          <option value="VIRTUAL">{t('virtual')}</option>
        </Select>
      </Grid>
    </div>
  );
}

function AvailabilityTab({ d, set, errors }: TabProps) {
  const t = useDT('dashboard.serviceEditor');
  const min = t('minutes');
  const common = (
    <>
      <NumberInput label={t('minNotice')} suffix={min} value={d.minNoticeMinutes} onChange={(v) => set('minNoticeMinutes', v ?? 0)} error={errors.minNoticeMinutes} hint={t('minNoticeHint')} />
      <NumberInput label={t('maxDaysAhead')} suffix={t('days')} min={1} value={d.maxDaysAhead} onChange={(v) => set('maxDaysAhead', v ?? 1)} error={errors.maxDaysAhead} />
    </>
  );
  if (d.model === 'NIGHTLY_STAY')
    return (
      <Grid>
        <NumberInput label={t('minNights')} min={1} value={d.minNights} onChange={(v) => set('minNights', v ?? 1)} error={errors.minNights} />
        <NumberInput label={t('maxNights')} min={1} value={d.maxNights} onChange={(v) => set('maxNights', v ?? 1)} error={errors.maxNights} />
        <Input label={t('checkInTime')} type="time" value={d.checkInTime} onChange={(e) => set('checkInTime', e.target.value)} error={errors.checkInTime} />
        <Input label={t('checkOutTime')} type="time" value={d.checkOutTime} onChange={(e) => set('checkOutTime', e.target.value)} error={errors.checkOutTime} />
        <NumberInput label={t('maxRooms')} min={1} value={d.maxQuantity} onChange={(v) => set('maxQuantity', v ?? 1)} error={errors.maxQuantity} hint={t('maxRoomsHint')} />
        {common}
      </Grid>
    );
  return (
    <Grid>
      <NumberInput
        label={d.model === 'RESOURCE_WINDOW' ? t('minDuration') : d.model === 'CAPACITY_SESSION' ? t('sessionLength') : t('duration')}
        suffix={min}
        min={5}
        value={d.durationMinutes}
        onChange={(v) => set('durationMinutes', v ?? 5)}
        error={errors.durationMinutes}
        hint={d.model === 'RESOURCE_WINDOW' ? t('minDurationHint') : undefined}
      />
      {d.model === 'RESOURCE_WINDOW' && (
        <NumberInput label={t('maxDuration')} suffix={min} min={5} nullable value={d.maxDurationMinutes} onChange={(v) => set('maxDurationMinutes', v)} error={errors.maxDurationMinutes} />
      )}
      {d.model !== 'CAPACITY_SESSION' && (
        <>
          <NumberInput label={t('bufferBefore')} suffix={min} value={d.bufferBeforeMinutes} onChange={(v) => set('bufferBeforeMinutes', v ?? 0)} error={errors.bufferBeforeMinutes} hint={t('bufferHint')} />
          <NumberInput label={t('bufferAfter')} suffix={min} value={d.bufferAfterMinutes} onChange={(v) => set('bufferAfterMinutes', v ?? 0)} error={errors.bufferAfterMinutes} />
          <Select label={t('slotInterval')} value={d.slotIntervalMinutes} onChange={(e) => set('slotIntervalMinutes', Number(e.target.value))} error={errors.slotIntervalMinutes} hint={t('slotIntervalHint')}>
            {SLOT_INTERVALS.map((n) => (
              <option key={n} value={n}>
                {t('everyMinutes', { n })}
              </option>
            ))}
          </Select>
        </>
      )}
      <NumberInput
        label={d.model === 'CAPACITY_SESSION' ? t('maxSeats') : d.model === 'RESOURCE_WINDOW' ? t('maxUnits') : t('maxPeople')}
        min={1}
        value={d.maxQuantity}
        onChange={(v) => set('maxQuantity', v ?? 1)}
        error={errors.maxQuantity}
        hint={t('maxQuantityHint')}
      />
      {common}
    </Grid>
  );
}

function PricingTab({ d, set, errors }: TabProps) {
  const t = useDT('dashboard.serviceEditor');
  const [sample, setSample] = useState({ quantity: 1, durationMinutes: d.durationMinutes * 2, nights: 2 });
  const quote = useMemo(() => previewQuote(d, sample), [d, sample]);
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="flex flex-col gap-4">
        <Grid>
          <Input label={t('price')} inputMode="decimal" value={d.price} onChange={(e) => set('price', e.target.value)} error={errors.price} hint={t('priceHint')} />
          <Select label={t('priceUnit')} value={d.priceUnit} onChange={(e) => set('priceUnit', e.target.value as ServiceDraft['priceUnit'])} error={errors.priceUnit}>
            {PRICE_UNITS.map((u) => (
              <option key={u} value={u}>
                {t(`units.${u}`)}
              </option>
            ))}
          </Select>
          <Input label={t('currency')} value={d.currency} maxLength={3} onChange={(e) => set('currency', e.target.value.toUpperCase())} error={errors.currency} />
          <Input label={t('tax')} inputMode="decimal" value={d.taxPercent} onChange={(e) => set('taxPercent', e.target.value)} error={errors.taxPercent} hint={t('taxHint')} />
        </Grid>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{t('paymentMode')}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {PAYMENT_MODES.map((m) => (
              <label key={m} className={cn('flex min-h-14 cursor-pointer items-start gap-3 rounded-xl border-2 p-3 has-[:focus-visible]:outline-3', d.paymentMode === m ? 'border-brand bg-brand-soft/30' : 'border-line')}>
                <input type="radio" name="paymentMode" value={m} checked={d.paymentMode === m} onChange={() => set('paymentMode', m)} className="mt-1 h-4 w-4 accent-[var(--brand)]" />
                <span>
                  <span className="block text-sm font-semibold">{t(`payment.${m}.title`)}</span>
                  <span className="block text-xs text-ink-muted">{t(`payment.${m}.body`)}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {d.paymentMode === 'DEPOSIT' && (
          <Grid>
            <Select label={t('depositKind')} value={d.depositKind} onChange={(e) => set('depositKind', e.target.value as ServiceDraft['depositKind'])}>
              <option value="percent">{t('depositPercent')}</option>
              <option value="fixed">{t('depositFixed')}</option>
            </Select>
            <Input
              label={d.depositKind === 'percent' ? t('depositPercentValue') : t('depositFixedValue', { currency: d.currency })}
              inputMode="decimal"
              value={d.deposit}
              onChange={(e) => set('deposit', e.target.value)}
              error={errors.deposit}
            />
          </Grid>
        )}
      </div>
      <aside aria-labelledby="quote-preview" className="self-start rounded-2xl border border-line bg-canvas p-4">
        <h3 id="quote-preview" className="mb-3 text-sm font-semibold">
          {t('preview')}
        </h3>
        <div className="mb-3 grid grid-cols-2 gap-2">
          <NumberInput label={d.model === 'NIGHTLY_STAY' ? t('rooms') : d.model === 'RESOURCE_WINDOW' ? t('unitsLabel') : t('people')} min={1} value={sample.quantity} onChange={(v) => setSample({ ...sample, quantity: Math.max(1, v ?? 1) })} />
          {d.priceUnit === 'PER_UNIT_TIME' && <NumberInput label={t('sampleDuration')} min={5} value={sample.durationMinutes} onChange={(v) => setSample({ ...sample, durationMinutes: Math.max(5, v ?? 5) })} />}
          {d.priceUnit === 'PER_NIGHT' && <NumberInput label={t('nights')} min={1} value={sample.nights} onChange={(v) => setSample({ ...sample, nights: Math.max(1, v ?? 1) })} />}
        </div>
        <div aria-live="polite">
          {quote ? (
            <dl className="flex flex-col gap-1 text-sm">
              {quote.lines.map((l, i) => (
                <div key={i} className="flex justify-between gap-2">
                  <dt className="text-ink-muted">{l.label}</dt>
                  <dd className="tabular">{formatMoney(l.amount_minor, quote.currency)}</dd>
                </div>
              ))}
              <div className="flex justify-between gap-2">
                <dt className="text-ink-muted">{t('taxLine')}</dt>
                <dd className="tabular">{formatMoney(quote.tax_minor, quote.currency)}</dd>
              </div>
              <div className="mt-1 flex justify-between gap-2 border-t border-line pt-2 font-semibold">
                <dt>{t('total')}</dt>
                <dd className="tabular">{formatMoney(quote.total_minor, quote.currency)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-muted">{t('dueNow')}</dt>
                <dd className="tabular font-medium">{formatMoney(quote.due_now_minor, quote.currency)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-muted">{t('balance')}</dt>
                <dd className="tabular">{formatMoney(quote.balance_minor, quote.currency)}</dd>
              </div>
            </dl>
          ) : (
            <p className="text-sm text-ink-muted">{t('previewInvalid')}</p>
          )}
        </div>
        {d.priceUnit === 'PER_NIGHT' && <p className="mt-3 text-xs text-ink-muted">{t('previewNightsHint')}</p>}
      </aside>
    </div>
  );
}

function ResourcesTab({ d, set, errors }: TabProps) {
  const t = useDT('dashboard.serviceEditor');
  const tr = useDT('dashboard.resourceTypesPlural');
  const resources = useResources();
  const [newRole, setNewRole] = useState('');
  const [roleError, setRoleError] = useState<string | null>(null);
  const roles = [...new Set([...d.links.map((l) => l.role), ...(d.links.length ? [] : [suggestedRoles(d.model)[0]!])])];
  const list = resources.items.filter((r) => r.active || d.links.some((l) => l.resourceId === r.id));
  const byType = RESOURCE_TYPES.map((ty) => ({ ty, items: list.filter((r) => r.type === ty) })).filter((g) => g.items.length);

  const toggle = (resourceId: string, role: string, on: boolean) => {
    const rest = d.links.filter((l) => !(l.resourceId === resourceId && l.role === role));
    set('links', on ? [...rest, { resourceId, role }] : rest);
  };
  const addRole = () => {
    const r = newRole.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!/^[a-z][a-z0-9_]{0,29}$/.test(r)) return setRoleError(t('roleInvalid'));
    if (roles.includes(r)) return setRoleError(t('roleExists'));
    setRoleError(null);
    setNewRole('');
    // A role exists once at least one resource is ticked; add the first resource as a start.
    const first = list[0];
    if (first) set('links', [...d.links, { resourceId: first.id, role: r }]);
  };

  if (resources.isPending) return <Skeleton className="h-48" />;
  if (resources.items.length === 0)
    return (
      <Alert tone="info" title={t('noResourcesTitle')} action={<LinkButton href="/dashboard/resources" variant="secondary" size="sm">{t('manageResources')}</LinkButton>}>
        {t('noResourcesBody')}
      </Alert>
    );

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-ink-muted">{t(`rolesIntro.${d.model}`)}</p>
      {errors.links && (
        <p role="alert" className="text-sm font-medium text-danger">
          {errors.links}
        </p>
      )}
      {d.links.length === 0 && d.model !== 'CAPACITY_SESSION' && <Alert tone="warning">{t('noLinksWarning')}</Alert>}
      {roles.map((role) => (
        <fieldset key={role} className="rounded-2xl border border-line p-4">
          <legend className="px-1 text-sm font-semibold">{t('roleLegend', { role })}</legend>
          <div className="flex flex-col gap-3">
            {byType.map((g) => (
              <div key={g.ty}>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-subtle">{tr(g.ty)}</p>
                <div className="grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
                  {g.items.map((r) => (
                    <Checkbox
                      key={r.id}
                      label={r.active ? r.name : `${r.name} (${t('inactive')})`}
                      checked={d.links.some((l) => l.resourceId === r.id && l.role === role)}
                      onChange={(e) => toggle(r.id, role, e.target.checked)}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </fieldset>
      ))}
      <div className="flex flex-wrap items-end gap-2">
        <Input label={t('addRole')} hint={t('addRoleHint', { examples: suggestedRoles(d.model).join(', ') })} value={newRole} onChange={(e) => setNewRole(e.target.value)} error={roleError ?? undefined} list="role-suggestions" wrapperClassName="w-64" />
        <datalist id="role-suggestions">
          {suggestedRoles(d.model).map((r) => (
            <option key={r} value={r} />
          ))}
        </datalist>
        <Button variant="secondary" onClick={addRole} className="mb-[22px]">
          <Plus size={16} aria-hidden="true" />
          {t('addRoleCta')}
        </Button>
      </div>
    </div>
  );
}

function PoliciesTab({ d, set, errors, isEdit }: TabProps & { isEdit: boolean }) {
  const t = useDT('dashboard.serviceEditor');
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <NumberInput
        label={t('cancelCutoff')}
        suffix={t('hours')}
        value={Math.round(d.cancelCutoffMinutes / 60)}
        onChange={(v) => set('cancelCutoffMinutes', (v ?? 0) * 60)}
        error={errors.cancelCutoffMinutes}
        hint={t('cancelCutoffHint')}
      />
      <Checkbox label={t('requiresApproval')} hint={t('requiresApprovalHint')} checked={d.requiresApproval} onChange={(e) => set('requiresApproval', e.target.checked)} />
      <Checkbox label={t('onlineBookable')} hint={t('onlineBookableHint')} checked={d.onlineBookable} onChange={(e) => set('onlineBookable', e.target.checked)} />
      {isEdit && <Checkbox label={t('active')} hint={t('activeHint')} checked={d.active} onChange={(e) => set('active', e.target.checked)} />}
    </div>
  );
}
