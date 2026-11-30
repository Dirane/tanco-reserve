'use client';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, BedDouble, CalendarClock, Bike, CheckCircle2, CircleDot, Plus, Save, Users } from 'lucide-react';
import { PAYMENT_MODES, PRICE_UNITS, RESOURCE_TYPES, SERVICE_MODELS, type ServiceModel } from '@tanco/shared';
import { isApiError } from '@/lib/api';
import { canManage, useAuth } from '@/lib/auth';
import { formatMoney } from '@/lib/format';
import type { Service, ServiceLink } from '@/lib/types-admin';
import { Alert, Badge, Button, Card, CardBody, CardHeader, Checkbox, ErrorState, Input, LinkButton, Select, Skeleton, StepProgress, Textarea, cn, useToast } from '@/components/ui';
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
  REQUIREMENT_PRESETS,
  humanizeRole,
  requirementKey,
  requirementType,
  roleFromLabel,
  suggestedRoles,
  tabErrors,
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
  // Lives above EditorForm, which remounts after each save (new revision), so "Save and continue" keeps its place.
  const [tab, setTab] = useState<ServiceTab>('general');
  const tenant = useTenant();
  const rules = useAdminQuery<{ currency?: string }>(['booking-rules'], '/v1/admin/booking-rules', undefined, { enabled: !serviceId });
  const q = useAdminQuery<Service>(['services', serviceId], `/v1/admin/services/${serviceId}`, undefined, { enabled: !!serviceId });
  if (tenant.isPending || (serviceId && q.isPending)) return <Skeleton className="h-96" />;
  if (tenant.isError) return <ErrorState error={tenant.error} onRetry={() => tenant.refetch()} />;
  if (serviceId && q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const currency = tenant.data?.currency ?? rules.data?.currency ?? 'USD';
  if (serviceId && q.data) return <EditorForm key={`${q.data.id}-${q.data.revision ?? ''}`} service={q.data} initial={draftFromService(q.data)} tab={tab} setTab={setTab} />;
  return <CreateFlow currency={currency} />;
}

function CreateFlow({ currency }: { currency: string }) {
  const t = useDT('dashboard.serviceEditor');
  const tm = useDT('dashboard.models');
  const [model, setModel] = useState<ServiceModel | null>(null);
  const [tab, setTab] = useState<ServiceTab>('general');
  if (model) return <EditorForm initial={defaultDraft(model, currency)} onChangeModel={() => setModel(null)} tab={tab} setTab={setTab} />;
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

const CREATED_KEY = 'service-created';

function EditorForm({
  service,
  initial,
  onChangeModel,
  tab,
  setTab,
}: {
  service?: Service;
  initial: ServiceDraft;
  onChangeModel?: () => void;
  tab: ServiceTab;
  setTab: (t: ServiceTab) => void;
}) {
  const t = useDT('dashboard.serviceEditor');
  const tm = useDT('dashboard.models');
  const router = useRouter();
  const toast = useToast();
  const { role } = useAuth();
  const editable = canManage(role);
  const [d, setD] = useState<ServiceDraft>(initial);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** Create flow: steps the owner has finished with "Continue". */
  const [completed, setCompleted] = useState<Set<ServiceTab>>(new Set());
  const [justCreated] = useState(() => {
    if (!service || typeof window === 'undefined') return false;
    const hit = sessionStorage.getItem(CREATED_KEY) === service.id;
    if (hit) sessionStorage.removeItem(CREATED_KEY);
    return hit;
  });
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const topRef = useRef<HTMLDivElement>(null);
  const mode = service ? 'patch' : 'create';
  const creating = !service;
  const dirty = JSON.stringify(d) !== JSON.stringify(initial);
  const idx = SERVICE_TABS.indexOf(tab);
  const nextTab = SERVICE_TABS[idx + 1];
  const prevTab = SERVICE_TABS[idx - 1];

  const create = useAdminMutation<Record<string, unknown>, Service>((body) => ({ path: '/v1/admin/services', method: 'POST', body }), { invalidate: [['services'], ['restaurant']] });
  const patch = useAdminMutation<Record<string, unknown>, Service>((body) => ({ path: `/v1/admin/services/${service?.id}`, method: 'PATCH', body }), { invalidate: [['services'], ['restaurant']] });
  const putLinks = useAdminMutation<{ id: string; links: ServiceLink[] }>(({ id, links }) => ({ path: `/v1/admin/services/${id}/resources`, method: 'PUT', body: { links } }), { invalidate: [['services'], ['restaurant']] });

  // Warn before leaving the page with unsaved edits (browser's own dialog).
  useEffect(() => {
    if (!dirty || !editable) return;
    const onLeave = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [dirty, editable]);

  const set = <K extends keyof ServiceDraft>(k: K, v: ServiceDraft[K]) => {
    setD((s) => ({ ...s, [k]: v }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
  };
  const badTabs = errorTabs(errors);

  const goTab = (x: ServiceTab) => {
    setTab(x);
    setFormError(null);
    topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  /** Create flow: check only this step, mark it done and move to the next one. */
  const continueStep = () => {
    const errs = tabErrors(validateDraft(d, mode), tab);
    if (Object.keys(errs).length) {
      setErrors((e) => ({ ...e, ...errs }));
      setFormError(t('fixStep'));
      return;
    }
    setCompleted((c) => new Set(c).add(tab));
    if (nextTab) goTab(nextTab);
  };

  const save = async (then?: ServiceTab) => {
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
      if (!service && id) {
        sessionStorage.setItem(CREATED_KEY, id);
        setTab('general');
        router.replace(`/dashboard/services/${id}`);
      } else if (then) goTab(then);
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
    let next: ServiceTab | null = null;
    if (e.key === 'ArrowRight') next = SERVICE_TABS[(idx + 1) % SERVICE_TABS.length]!;
    if (e.key === 'ArrowLeft') next = SERVICE_TABS[(idx - 1 + SERVICE_TABS.length) % SERVICE_TABS.length]!;
    if (e.key === 'Home') next = SERVICE_TABS[0];
    if (e.key === 'End') next = SERVICE_TABS[SERVICE_TABS.length - 1]!;
    if (next) {
      e.preventDefault();
      setTab(next);
      tabRefs.current[next]?.focus();
    }
  };

  const Icon = MODEL_ICONS[d.model];
  const panel = (
    <fieldset disabled={!editable} className="min-w-0">
      {tab === 'general' && <GeneralTab d={d} set={set} errors={errors} onChangeModel={service ? undefined : onChangeModel} />}
      {tab === 'availability' && <AvailabilityTab d={d} set={set} errors={errors} />}
      {tab === 'pricing' && <PricingTab d={d} set={set} errors={errors} />}
      {tab === 'resources' && <ResourcesTab d={d} set={set} errors={errors} />}
      {tab === 'forms' && <IntakeBuilder value={d.intakeFields} onChange={(v) => set('intakeFields', v)} error={errors.intakeFields} disabled={!editable} />}
      {tab === 'policies' && <PoliciesTab d={d} set={set} errors={errors} isEdit={!!service} />}
    </fieldset>
  );

  return (
    <>
      <div ref={topRef} className="scroll-mt-24" />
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
      {justCreated && service && <CreatedNotice service={service} onResources={() => goTab('resources')} />}
      {formError && (
        <Alert tone="danger" live reveal className="mb-4">
          {formError}
        </Alert>
      )}
      {creating ? (
        <>
          <StepProgress
            label={t('stepsLabel')}
            current={tab}
            onSelect={(k) => goTab(k as ServiceTab)}
            steps={SERVICE_TABS.map((x) => ({ key: x, label: t(`tabs.${x}`), done: completed.has(x) && !badTabs.has(x) }))}
            className="mb-4"
          />
          <Card>
            <CardHeader title={t(`stepTitle.${tab}`)} description={t(`stepBody.${tab}`)} />
            <CardBody>{panel}</CardBody>
          </Card>
        </>
      ) : (
        <>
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
                {panel}
              </div>
            </CardBody>
          </Card>
        </>
      )}
      {editable && (
        <div className="sticky bottom-0 z-10 -mx-4 mt-4 flex flex-wrap items-center gap-2 border-t border-line bg-canvas/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border">
          {creating ? (
            <>
              {prevTab && (
                <Button variant="ghost" onClick={() => goTab(prevTab)}>
                  <ArrowLeft size={16} aria-hidden="true" />
                  {t('previous')}
                </Button>
              )}
              <p className="mr-auto hidden text-sm text-ink-muted sm:block">{nextTab ? t('createLater') : t('createReady')}</p>
              {nextTab ? (
                <Button size="lg" onClick={continueStep} className="ml-auto">
                  {t('continueTo', { step: t(`tabs.${nextTab}`) })}
                  <ArrowRight size={16} aria-hidden="true" />
                </Button>
              ) : (
                <Button size="lg" onClick={() => save()} loading={saving} className="ml-auto">
                  {!saving && <Save size={16} aria-hidden="true" />}
                  {t('create')}
                </Button>
              )}
            </>
          ) : (
            <>
              <p role="status" className={cn('mr-auto flex items-center gap-1.5 text-sm', dirty ? 'font-medium text-warning' : 'text-ink-muted')}>
                {dirty ? <CircleDot size={14} aria-hidden="true" /> : <CheckCircle2 size={14} aria-hidden="true" className="text-success" />}
                {dirty ? t('unsaved') : t('allSaved')}
              </p>
              {nextTab && (
                <Button variant="secondary" onClick={() => (dirty ? save(nextTab) : goTab(nextTab))} disabled={saving}>
                  {dirty ? t('saveNext', { step: t(`tabs.${nextTab}`) }) : t('goTo', { step: t(`tabs.${nextTab}`) })}
                  <ArrowRight size={16} aria-hidden="true" />
                </Button>
              )}
              <Button size="lg" onClick={() => (dirty ? save() : toast.show(t('nothingToSave')))} loading={saving} inactive={!dirty}>
                {!saving && <Save size={16} aria-hidden="true" />}
                {t('save')}
              </Button>
            </>
          )}
        </div>
      )}
    </>
  );
}

/**
 * Shown once right after a service is created: what happened, whether customers can book it yet,
 * and the one thing still needed (link resources, schedule sessions, finish setup).
 */
function CreatedNotice({ service, onResources }: { service: Service; onResources: () => void }) {
  const t = useDT('dashboard.serviceEditor');
  const tenant = useTenant();
  const draft = tenant.data?.status === 'DRAFT';
  const needsSessions = service.model === 'CAPACITY_SESSION';
  const needsResources = !needsSessions && !(service.links?.length ?? 0);
  const hidden = !service.onlineBookable || !service.active;
  const body = needsResources
    ? t('createdNeedsResources')
    : needsSessions
      ? t('createdNeedsSessions')
      : draft
        ? t('createdBodyDraft')
        : hidden
          ? t('createdBodyHidden')
          : t('createdBodyLive');
  return (
    <Alert
      tone={needsResources || needsSessions ? 'info' : 'success'}
      live
      title={t('createdTitle', { name: service.name })}
      className="mb-4"
      action={
        <div className="flex flex-wrap gap-2">
          {needsResources && (
            <Button size="sm" onClick={onResources}>
              {t('linkResources')}
              <ArrowRight size={14} aria-hidden="true" />
            </Button>
          )}
          {needsSessions && (
            <LinkButton href="/dashboard/sessions" size="sm">
              {t('scheduleSessions')}
              <ArrowRight size={14} aria-hidden="true" />
            </LinkButton>
          )}
          {draft && !needsResources && !needsSessions && (
            <LinkButton href="/dashboard/setup" size="sm">
              {t('continueSetup')}
              <ArrowRight size={14} aria-hidden="true" />
            </LinkButton>
          )}
          <LinkButton href="/dashboard/services/new" variant="secondary" size="sm">
            <Plus size={14} aria-hidden="true" />
            {t('addAnother')}
          </LinkButton>
        </div>
      }
    >
      {body}
    </Alert>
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
  // Requirements added in this session that have nothing ticked yet (links only exist for ticked resources).
  const [extra, setExtra] = useState<string[]>([]);
  const [preset, setPreset] = useState<string>('');
  const [custom, setCustom] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState<Record<string, boolean>>({});
  const linked = [...new Set(d.links.map((l) => l.role))];
  const roles = [...new Set([...linked, ...extra, ...(linked.length || extra.length ? [] : [suggestedRoles(d.model)[0]!])])];
  const list = resources.items.filter((r) => r.active || d.links.some((l) => l.resourceId === r.id));
  const label = (role: string) => {
    const k = requirementKey(role, d.model);
    return k ? t(`requirement.${k}`) : humanizeRole(role);
  };

  const toggle = (resourceId: string, role: string, on: boolean) => {
    const rest = d.links.filter((l) => !(l.resourceId === resourceId && l.role === role));
    set('links', on ? [...rest, { resourceId, role }] : rest);
  };
  const removeRole = (role: string) => {
    set('links', d.links.filter((l) => l.role !== role));
    setExtra((x) => x.filter((r) => r !== role));
  };
  const addRole = () => {
    const role = preset === 'custom' ? roleFromLabel(custom) : preset || null;
    if (!role) return setAddError(preset === 'custom' ? t('requirementNameMissing') : t('requirementPick'));
    if (roles.includes(role)) return setAddError(t('requirementExists', { name: label(role) }));
    setAddError(null);
    setExtra((x) => [...x, role]);
    setPreset('');
    setCustom('');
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
      <p className="text-sm text-ink-muted">{t(`needsIntro.${d.model}`)}</p>
      {errors.links && (
        <p role="alert" className="text-sm font-medium text-danger">
          {errors.links}
        </p>
      )}
      {d.links.length === 0 && d.model !== 'CAPACITY_SESSION' && <Alert tone="warning">{t('noLinksWarning')}</Alert>}
      {roles.map((role) => {
        const pref = requirementType(role, d.links.map((l) => ({ role: l.role, resourceType: l.resourceType ?? list.find((r) => r.id === l.resourceId)?.type })));
        const ticked = d.links.filter((l) => l.role === role).length;
        const matching = pref ? list.filter((r) => r.type === pref) : list;
        const others = pref ? list.filter((r) => r.type !== pref) : [];
        const otherTicked = others.some((r) => d.links.some((l) => l.resourceId === r.id && l.role === role));
        const expanded = showAll[role] || otherTicked || matching.length === 0;
        const visible = expanded ? list : matching;
        const byType = RESOURCE_TYPES.map((ty) => ({ ty, items: visible.filter((r) => r.type === ty) })).filter((g) => g.items.length);
        return (
          <fieldset key={role} className="min-w-0 rounded-2xl border border-line p-4">
            <legend className="sr-only">{t('requirementLegend', { name: label(role) })}</legend>
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold" aria-hidden="true">
                  {label(role)}
                </p>
                <p className="text-sm text-ink-muted">{t(d.model === 'RESOURCE_WINDOW' ? 'requirementRuleUnits' : 'requirementRule', { name: label(role).toLowerCase() })}</p>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={ticked ? 'success' : 'warning'}>{t('requirementTicked', { count: ticked })}</Badge>
                {roles.length > 1 && (
                  <Button variant="ghost" size="sm" className="min-h-11" onClick={() => removeRole(role)} aria-label={t('requirementRemoveLabel', { name: label(role) })}>
                    {t('requirementRemove')}
                  </Button>
                )}
              </div>
            </div>
            {ticked === 0 && extra.includes(role) && <p className="mb-2 text-sm text-warning">{t('requirementEmpty')}</p>}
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
              {pref && others.length > 0 && !otherTicked && matching.length > 0 && (
                <button type="button" onClick={() => setShowAll((s) => ({ ...s, [role]: !expanded }))} aria-expanded={expanded} className="min-h-11 self-start text-sm font-medium text-brand underline-offset-2 hover:underline">
                  {expanded ? t('requirementShowMatching', { type: tr(pref).toLowerCase() }) : t('requirementShowAll')}
                </button>
              )}
            </div>
          </fieldset>
        );
      })}
      <div className="rounded-2xl border border-dashed border-line-strong p-4">
        <p className="font-medium">{t('requirementAddTitle')}</p>
        <p className="mb-3 text-sm text-ink-muted">{t('requirementAddBody')}</p>
        <div className="flex flex-wrap items-start gap-2">
          <Select label={t('requirementAddLabel')} value={preset} onChange={(e) => (setPreset(e.target.value), setAddError(null))} wrapperClassName="w-56" error={preset !== 'custom' ? addError ?? undefined : undefined}>
            <option value="">{t('requirementChoose')}</option>
            {REQUIREMENT_PRESETS.filter((p) => !roles.includes(p)).map((p) => (
              <option key={p} value={p}>
                {t(`requirement.${p}`)}
              </option>
            ))}
            <option value="custom">{t('requirementCustom')}</option>
          </Select>
          {preset === 'custom' && (
            <Input label={t('requirementName')} hint={t('requirementNameHint')} value={custom} maxLength={40} onChange={(e) => (setCustom(e.target.value), setAddError(null))} error={addError ?? undefined} wrapperClassName="w-56" />
          )}
          <Button variant="secondary" onClick={addRole} className="mt-[26px]">
            <Plus size={16} aria-hidden="true" />
            {t('requirementAdd')}
          </Button>
        </div>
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
