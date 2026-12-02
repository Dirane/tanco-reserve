'use client';
import { useId, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Tag, Trash2 } from 'lucide-react';
import { billingTermsSchema, INDUSTRIES, PLAN_FEATURE_GROUPS, planCreateSchema, planUpdateSchema, promotionCreateSchema, promotionUpdateSchema } from '@tanco/shared';
import { apiFetch, isApiError } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { Alert, Badge, Button, Checkbox, Dialog, EmptyState, ErrorState, Input, Select, Skeleton, Textarea, useToast } from '@/components/ui';
import { planPrice } from '@/components/billing/PlanCard';
import { Pagination } from './Pagination';
import { useDT } from '@/components/dashboard/universal/i18n';

interface Plan {
  id: string;
  name: string;
  description: string;
  industry: string | null;
  priceMinor: number;
  currency: string;
  trialDays: number;
  features: string[];
  includes: string[];
  highlighted: boolean;
  active: boolean;
  sortOrder: number;
  subscribers: { active: number; trialing: number };
}
interface Promotion {
  id: string;
  code: string;
  description: string;
  kind: 'PERCENT' | 'AMOUNT';
  value: number;
  durationMonths: number | null;
  planIds: string[];
  startsAt: string | null;
  endsAt: string | null;
  maxRedemptions: number | null;
  redemptionCount: number;
  active: boolean;
}
interface Overview {
  currency: string;
  stats: { active: number; trialing: number; canceled: number; withoutPlan: number; monthlyRevenueMinor: number };
  plans: Plan[];
  promotions: Promotion[];
  terms: Term[];
}
interface Term {
  months: number;
  discountPercent: number;
  active: boolean;
}

const KEY = ['platform', 'billing'] as const;
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
/** "49.99" → 4999; null when it isn't a money amount. */
export function toMinor(s: string): number | null {
  const v = s.trim().replace(/^\$/, '');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(v)) return null;
  return Math.round(Number(v) * 100);
}
const fromMinor = (n: number) => (n % 100 === 0 ? String(n / 100) : (n / 100).toFixed(2));

function useIndustryName() {
  const ti = useDT('dashboard.industries');
  const t = useDT('platform.billing');
  return (industry: string | null) => (industry ? ti(`${industry}.name`) : t('everyType'));
}

/** Tanco staff with billing.manage: revenue at a glance, plans per business type, promotion codes, subscriptions. */
export function PlatformBilling() {
  const t = useDT('platform.billing');
  const q = useQuery({ queryKey: KEY, queryFn: () => apiFetch<Overview>('/v1/platform/billing') });
  const [editingPlan, setEditingPlan] = useState<Plan | 'new' | null>(null);
  const [deletingPlan, setDeletingPlan] = useState<Plan | null>(null);
  const [editingPromo, setEditingPromo] = useState<Promotion | 'new' | null>(null);
  const [type, setType] = useState<string>('');
  const [promoPage, setPromoPage] = useState(1);
  const typeName = useIndustryName();

  if (q.isPending) return <Skeleton className="h-96" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const o = q.data;
  const typesWithPlans = new Set(o.plans.map((p) => p.industry).filter((x): x is string => !!x));
  const shown = o.plans.filter((p) => (type === '' ? true : type === 'default' ? p.industry === null : p.industry === type));
  const planName = (id: string) => o.plans.find((p) => p.id === id)?.name ?? id;

  const tiles: { label: string; value: string; hint?: string }[] = [
    { label: t('stats.revenue'), value: formatMoney(o.stats.monthlyRevenueMinor, o.currency), hint: t('stats.revenueHint') },
    { label: t('stats.active'), value: String(o.stats.active) },
    { label: t('stats.trialing'), value: String(o.stats.trialing) },
    { label: t('stats.withoutPlan'), value: String(o.stats.withoutPlan) },
  ];

  return (
    <>
      <h1 className="font-display text-3xl font-semibold tracking-tight">{t('title')}</h1>
      <p className="mt-1 max-w-3xl text-ink-muted">{t('subtitle')}</p>

      <dl className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((s) => (
          <div key={s.label} className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
            <dt className="text-sm text-ink-muted">{s.label}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular">{s.value}</dd>
            {s.hint && <dd className="text-xs text-ink-subtle">{s.hint}</dd>}
          </div>
        ))}
      </dl>

      {/* Plans */}
      <section aria-labelledby="plans-title" className="mt-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 id="plans-title" className="text-xl font-semibold">{t('plansTitle')}</h2>
            <p className="mt-1 max-w-2xl text-sm text-ink-muted">{t('plansBody')}</p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <Select label={t('typeFilter')} value={type} onChange={(e) => setType(e.target.value)} wrapperClassName="min-w-56">
              <option value="">{t('allPlans')}</option>
              <option value="default">{t('allTypes')}</option>
              {INDUSTRIES.map((i) => (
                <option key={i} value={i}>
                  {typeName(i)} · {typesWithPlans.has(i) ? t('ownPlans') : t('usesDefaults')}
                </option>
              ))}
            </Select>
            <Button onClick={() => setEditingPlan('new')}>
              <Plus size={16} aria-hidden="true" />
              {t('addPlan')}
            </Button>
          </div>
        </div>
        <div className="mt-4 overflow-x-auto rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
          {shown.length === 0 ? (
            <EmptyState title={type && type !== 'default' ? t('usesDefaults') : t('noPlans')} />
          ) : (
            <table className="w-full min-w-[820px] text-left text-sm">
              <caption className="sr-only">{t('plansCaption')}</caption>
              <thead className="border-b border-line text-xs uppercase tracking-wide text-ink-subtle">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">{t('plan')}</th>
                  <th scope="col" className="px-4 py-3 font-semibold">{t('type')}</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">{t('price')}</th>
                  <th scope="col" className="px-4 py-3 font-semibold">{t('trial')}</th>
                  <th scope="col" className="px-4 py-3 font-semibold">{t('subscribers')}</th>
                  <th scope="col" className="px-4 py-3 font-semibold">{t('status')}</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold"><span className="sr-only">{t('actions')}</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {shown.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3">
                      <span className="font-semibold">{p.name}</span>
                      {p.highlighted && <Badge tone="brand" className="ml-2">{t('popular')}</Badge>}
                    </td>
                    <td className="px-4 py-3">{typeName(p.industry)}</td>
                    <td className="tabular px-4 py-3 text-right font-semibold">{planPrice(p.priceMinor, p.currency)}</td>
                    <td className="px-4 py-3">{t('trialDays', { count: p.trialDays })}</td>
                    <td className="px-4 py-3 text-ink-muted">{t('subscribersValue', { active: p.subscribers.active, trialing: p.subscribers.trialing })}</td>
                    <td className="px-4 py-3">
                      <Badge tone={p.active ? 'success' : 'neutral'}>{p.active ? t('shown') : t('hidden')}</Badge>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <Button variant="ghost" size="sm" onClick={() => setEditingPlan(p)} aria-label={`${t('edit')} ${p.name}`}>
                        <Pencil size={14} aria-hidden="true" />
                        {t('edit')}
                      </Button>
                      {p.subscribers.active + p.subscribers.trialing === 0 && (
                        <Button variant="ghost" size="sm" onClick={() => setDeletingPlan(p)} aria-label={`${t('delete')} ${p.name}`}>
                          <Trash2 size={14} aria-hidden="true" />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* Promotions */}
      <section aria-labelledby="promos-title" className="mt-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 id="promos-title" className="text-xl font-semibold">{t('promosTitle')}</h2>
            <p className="mt-1 max-w-2xl text-sm text-ink-muted">{t('promosBody')}</p>
          </div>
          <Button onClick={() => setEditingPromo('new')}>
            <Tag size={16} aria-hidden="true" />
            {t('addPromo')}
          </Button>
        </div>
        <div className="mt-4 overflow-x-auto rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
          {o.promotions.length === 0 ? (
            <EmptyState title={t('noPromos')} />
          ) : (
            <table className="w-full min-w-[880px] text-left text-sm">
              <caption className="sr-only">{t('promosCaption')}</caption>
              <thead className="border-b border-line text-xs uppercase tracking-wide text-ink-subtle">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">{t('code')}</th>
                  <th scope="col" className="px-4 py-3 font-semibold">{t('discount')}</th>
                  <th scope="col" className="px-4 py-3 font-semibold">{t('duration')}</th>
                  <th scope="col" className="px-4 py-3 font-semibold">{t('plans')}</th>
                  <th scope="col" className="px-4 py-3 font-semibold">{t('valid')}</th>
                  <th scope="col" className="px-4 py-3 font-semibold">{t('used')}</th>
                  <th scope="col" className="px-4 py-3 font-semibold">{t('status')}</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold"><span className="sr-only">{t('actions')}</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {o.promotions.slice((promoPage - 1) * 10, promoPage * 10).map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3">
                      <span className="font-mono font-semibold tracking-wide">{p.code}</span>
                      {p.description && <span className="block text-xs text-ink-muted">{p.description}</span>}
                    </td>
                    <td className="px-4 py-3">{p.kind === 'PERCENT' ? t('percent', { value: p.value }) : t('amount', { value: planPrice(p.value, o.currency) })}</td>
                    <td className="px-4 py-3">{p.durationMonths === null ? t('forever') : t('months', { count: p.durationMonths })}</td>
                    <td className="px-4 py-3">{p.planIds.length ? p.planIds.map(planName).join(', ') : t('allPlans')}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-ink-muted">
                      {p.startsAt && p.endsAt
                        ? t('between', { from: day(p.startsAt), to: day(p.endsAt) })
                        : p.startsAt
                          ? t('from', { date: day(p.startsAt) })
                          : p.endsAt
                            ? t('until', { date: day(p.endsAt) })
                            : t('always')}
                    </td>
                    <td className="tabular px-4 py-3">{p.maxRedemptions === null ? p.redemptionCount : t('usedOf', { used: p.redemptionCount, max: p.maxRedemptions })}</td>
                    <td className="px-4 py-3">
                      <Badge tone={p.active ? 'success' : 'neutral'}>{p.active ? t('on') : t('off')}</Badge>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button variant="ghost" size="sm" onClick={() => setEditingPromo(p)} aria-label={`${t('edit')} ${p.code}`}>
                        <Pencil size={14} aria-hidden="true" />
                        {t('edit')}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <Pagination page={promoPage} pageSize={10} total={o.promotions.length} onPage={setPromoPage} />
      </section>

      <TermsEditor terms={o.terms} />


      {editingPlan && <PlanDialog plan={editingPlan === 'new' ? null : editingPlan} onClose={() => setEditingPlan(null)} />}
      {editingPromo && <PromoDialog promo={editingPromo === 'new' ? null : editingPromo} plans={o.plans} onClose={() => setEditingPromo(null)} />}
      {deletingPlan && <DeletePlanDialog plan={deletingPlan} onClose={() => setDeletingPlan(null)} />}
    </>
  );
}


/** Billing periods on offer (months + discount). Saved as one list. */
function TermsEditor({ terms }: { terms: Term[] }) {
  const t = useDT('platform.billing');
  const toast = useToast();
  const [rows, setRows] = useState(() => terms.map((x) => ({ months: String(x.months), discountPercent: String(x.discountPercent), active: x.active })));
  const [error, setError] = useState<string | null>(null);
  const save = useSave((body: { terms: Term[] }) => apiFetch('/v1/platform/billing/terms', { method: 'PUT', body }));
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = { terms: rows.map((r) => ({ months: Number(r.months), discountPercent: Number(r.discountPercent || 0), active: r.active })) };
    if (!billingTermsSchema.safeParse(body).success || rows.some((r) => !/^\d+$/.test(r.months) || !/^\d*$/.test(r.discountPercent))) return setError(t('termsInvalid'));
    setError(null);
    try {
      await save.mutateAsync(body);
      toast.show(t('termsSaved'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('failed'));
    }
  };

  return (
    <section aria-labelledby="terms-title" className="mt-10">
      <h2 id="terms-title" className="text-xl font-semibold">{t('termsTitle')}</h2>
      <p className="mt-1 max-w-2xl text-sm text-ink-muted">{t('termsBody')}</p>
      <form onSubmit={submit} noValidate className="mt-4 rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
        {error && (
          <Alert tone="danger" live className="mb-3">
            {error}
          </Alert>
        )}
        <table className="w-full max-w-xl text-left text-sm">
          <caption className="sr-only">{t('termsCaption')}</caption>
          <thead className="text-xs uppercase tracking-wide text-ink-subtle">
            <tr>
              <th scope="col" className="py-2 pr-3 font-semibold">{t('months')}</th>
              <th scope="col" className="py-2 pr-3 font-semibold">{t('termDiscount')}</th>
              <th scope="col" className="py-2 pr-3 font-semibold">{t('termOffered')}</th>
              <th scope="col" className="py-2"><span className="sr-only">{t('actions')}</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="py-1.5 pr-3">
                  <input aria-label={t('months')} inputMode="numeric" value={r.months} onChange={(e) => set(i, { months: e.target.value })} className="min-h-11 w-24 rounded-xl border border-line-strong bg-surface px-3" />
                </td>
                <td className="py-1.5 pr-3">
                  <span className="inline-flex items-center gap-1">
                    <input aria-label={t('termDiscount')} inputMode="numeric" value={r.discountPercent} onChange={(e) => set(i, { discountPercent: e.target.value })} className="min-h-11 w-20 rounded-xl border border-line-strong bg-surface px-3" />%
                  </span>
                </td>
                <td className="py-1.5 pr-3">
                  <input type="checkbox" aria-label={t('termOffered')} checked={r.active} onChange={(e) => set(i, { active: e.target.checked })} className="h-5 w-5 accent-[var(--accent)]" />
                </td>
                <td className="py-1.5 text-right">
                  <Button type="button" variant="ghost" size="sm" aria-label={t('removeTerm', { months: r.months })} onClick={() => setRows((x) => x.filter((_, j) => j !== i))} disabled={rows.length === 1}>
                    <Trash2 size={14} aria-hidden="true" />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => setRows((x) => [...x, { months: '', discountPercent: '0', active: true }])} disabled={rows.length >= 8}>
            <Plus size={16} aria-hidden="true" />
            {t('addTerm')}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {t('saveTerms')}
          </Button>
        </div>
      </form>
    </section>
  );
}

function useSave<T>(fn: (body: T) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: KEY }) });
}

function PlanDialog({ plan, onClose }: { plan: Plan | null; onClose: () => void }) {
  const t = useDT('platform.billing');
  const toast = useToast();
  const typeName = useIndustryName();
  const [v, setV] = useState({
    name: plan?.name ?? '',
    industry: plan?.industry ?? '',
    price: plan ? fromMinor(plan.priceMinor) : '',
    trialDays: String(plan?.trialDays ?? 14),
    description: plan?.description ?? '',
    features: plan?.features.join('\n') ?? '',
    includes: plan?.includes ?? ([] as string[]),
    sortOrder: String(plan?.sortOrder ?? 0),
    highlighted: plan?.highlighted ?? false,
    active: plan?.active ?? true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const save = useSave((body: Record<string, unknown>) =>
    plan ? apiFetch(`/v1/platform/billing/plans/${plan.id}`, { method: 'PATCH', body }) : apiFetch('/v1/platform/billing/plans', { method: 'POST', body }),
  );
  const set = (k: keyof typeof v, val: string | boolean | string[]) => {
    setV((s) => ({ ...s, [k]: val }));
    setErrors((e) => ({ ...e, [k]: '' }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const priceMinor = toMinor(v.price);
    const body = {
      name: v.name,
      description: v.description,
      priceMinor: priceMinor ?? -1,
      trialDays: Number(v.trialDays || 0),
      features: v.features.split('\n').map((f) => f.trim()).filter(Boolean),
      includes: v.includes,
      highlighted: v.highlighted,
      active: v.active,
      sortOrder: Number(v.sortOrder || 0),
      ...(plan ? {} : { industry: v.industry || null }),
    };
    const parsed = (plan ? planUpdateSchema : planCreateSchema).safeParse(body);
    const errs: Record<string, string> = {};
    if (priceMinor === null) errs.price = t('priceInvalid');
    if (!parsed.success) for (const i of parsed.error.issues) errs[i.path[0] === 'priceMinor' ? 'price' : String(i.path[0])] ??= i.path[0] === 'priceMinor' ? t('priceInvalid') : i.message;
    setErrors(errs);
    if (Object.values(errs).some(Boolean)) return;
    setFormError(null);
    try {
      await save.mutateAsync(body);
      toast.show(plan ? t('planSaved', { name: v.name }) : t('planCreated', { name: v.name }));
      onClose();
    } catch (err) {
      if (isApiError(err, 'VALIDATION_ERROR')) setErrors(err.fieldErrors());
      setFormError(err instanceof Error ? err.message : t('failed'));
    }
  };

  const formId = useId();
  return (
    <Dialog
      open
      onClose={onClose}
      title={plan ? t('planDialogEdit', { name: plan.name }) : t('planDialogNew')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {plan ? t('save') : t('create')}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="flex flex-col gap-4">
        {formError && (
          <Alert tone="danger" live>
            {formError}
          </Alert>
        )}
        <Input label={t('nameLabel')} value={v.name} onChange={(e) => set('name', e.target.value)} error={errors.name || undefined} maxLength={40} required />
        {plan ? (
          <p className="text-sm">
            <span className="text-ink-muted">{t('typeLabel')}: </span>
            <span className="font-medium">{typeName(plan.industry)}</span>
          </p>
        ) : (
          <Select label={t('typeLabel')} hint={t('typeHint')} value={v.industry} onChange={(e) => set('industry', e.target.value)}>
            <option value="">{t('everyType')}</option>
            {INDUSTRIES.map((i) => (
              <option key={i} value={i}>
                {typeName(i)}
              </option>
            ))}
          </Select>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label={t('priceLabel')} hint={t('priceHint')} inputMode="decimal" value={v.price} onChange={(e) => set('price', e.target.value)} error={errors.price || undefined} required />
          <Input label={t('trialLabel')} hint={t('trialHint')} type="number" min={0} max={90} value={v.trialDays} onChange={(e) => set('trialDays', e.target.value)} error={errors.trialDays || undefined} />
        </div>
        {plan && plan.subscribers.active + plan.subscribers.trialing > 0 && toMinor(v.price) !== plan.priceMinor && (
          <Alert tone="info" live>
            {t('priceChangeNote')}
          </Alert>
        )}
        <Input label={t('descriptionLabel')} value={v.description} onChange={(e) => set('description', e.target.value)} maxLength={200} error={errors.description || undefined} />
        <Textarea label={t('featuresLabel')} hint={t('featuresHint')} rows={6} value={v.features} onChange={(e) => set('features', e.target.value)} error={errors.features || undefined} />
        <fieldset className="flex flex-col gap-1">
          <legend className="text-[15px] font-medium">{t('includesLegend')}</legend>
          <p className="mb-1 text-sm text-ink-muted">{t('includesHint')}</p>
          {PLAN_FEATURE_GROUPS.map((g) => (
            <div key={g.key} className="mt-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">{g.label}</p>
              {g.features.map((f) => (
                <Checkbox
                  key={f.key}
                  label={f.label}
                  checked={v.includes.includes(f.key)}
                  onChange={(e) => set('includes', e.target.checked ? [...v.includes, f.key] : v.includes.filter((x) => x !== f.key))}
                />
              ))}
            </div>
          ))}
        </fieldset>
        <Input label={t('orderLabel')} hint={t('orderHint')} type="number" min={0} max={1000} value={v.sortOrder} onChange={(e) => set('sortOrder', e.target.value)} wrapperClassName="max-w-40" />
        <div className="flex flex-col gap-1">
          <Checkbox label={t('highlightLabel')} checked={v.highlighted} onChange={(e) => set('highlighted', e.target.checked)} />
          <Checkbox label={t('activeLabel')} hint={t('activeHint')} checked={v.active} onChange={(e) => set('active', e.target.checked)} />
        </div>
      </form>
    </Dialog>
  );
}

function DeletePlanDialog({ plan, onClose }: { plan: Plan; onClose: () => void }) {
  const t = useDT('platform.billing');
  const toast = useToast();
  const del = useSave(() => apiFetch(`/v1/platform/billing/plans/${plan.id}`, { method: 'DELETE' }));
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('deleteTitle', { name: plan.name })}
      description={t('deleteBody')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant="danger"
            loading={del.isPending}
            onClick={async () => {
              try {
                await del.mutateAsync(undefined);
                toast.show(t('planDeleted', { name: plan.name }));
                onClose();
              } catch (err) {
                toast.show(err instanceof Error ? err.message : t('failed'), 'error');
              }
            }}
          >
            {t('deleteConfirm')}
          </Button>
        </>
      }
    />
  );
}

const toDayIso = (d: string) => (d ? new Date(`${d}T00:00:00.000Z`).toISOString() : null);
const fromIso = (iso: string | null) => (iso ? iso.slice(0, 10) : '');

function PromoDialog({ promo, plans, onClose }: { promo: Promotion | null; plans: Plan[]; onClose: () => void }) {
  const t = useDT('platform.billing');
  const toast = useToast();
  const typeName = useIndustryName();
  const [v, setV] = useState({
    code: promo?.code ?? '',
    description: promo?.description ?? '',
    kind: promo?.kind ?? ('PERCENT' as 'PERCENT' | 'AMOUNT'),
    value: promo ? (promo.kind === 'PERCENT' ? String(promo.value) : fromMinor(promo.value)) : '',
    durationMonths: promo?.durationMonths ? String(promo.durationMonths) : '',
    planIds: promo?.planIds ?? [],
    startsAt: fromIso(promo?.startsAt ?? null),
    endsAt: fromIso(promo?.endsAt ?? null),
    maxRedemptions: promo?.maxRedemptions ? String(promo.maxRedemptions) : '',
    active: promo?.active ?? true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const save = useSave((body: Record<string, unknown>) =>
    promo ? apiFetch(`/v1/platform/billing/promotions/${promo.id}`, { method: 'PATCH', body }) : apiFetch('/v1/platform/billing/promotions', { method: 'POST', body }),
  );
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => {
    setV((s) => ({ ...s, [k]: val }));
    setErrors((e) => ({ ...e, [k]: '' }));
  };
  const kindName = useId();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const shared = {
      description: v.description,
      planIds: v.planIds,
      startsAt: toDayIso(v.startsAt),
      endsAt: toDayIso(v.endsAt),
      maxRedemptions: v.maxRedemptions ? Number(v.maxRedemptions) : null,
      active: v.active,
    };
    let body: Record<string, unknown> = shared;
    if (!promo) {
      const value = v.kind === 'PERCENT' ? (/^\d{1,3}$/.test(v.value.trim()) ? Number(v.value) : null) : toMinor(v.value);
      if (value === null || value < 1 || (v.kind === 'PERCENT' && value > 100)) errs.value = v.kind === 'PERCENT' ? t('valueInvalidPercent') : t('valueInvalidAmount');
      body = { ...shared, code: v.code, kind: v.kind, value: value ?? 0, durationMonths: v.durationMonths ? Number(v.durationMonths) : null };
    }
    const parsed = (promo ? promotionUpdateSchema : promotionCreateSchema).safeParse(body);
    if (!parsed.success) for (const i of parsed.error.issues) errs[String(i.path[0])] ??= String(i.path[0]) === 'value' ? (v.kind === 'PERCENT' ? t('valueInvalidPercent') : t('valueInvalidAmount')) : i.message;
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setFormError(null);
    try {
      await save.mutateAsync(body);
      const code = promo?.code ?? v.code.trim().toUpperCase();
      toast.show(promo ? t('promoSaved', { code }) : t('promoCreated', { code }));
      onClose();
    } catch (err) {
      if (isApiError(err, 'VALIDATION_ERROR')) setErrors(err.fieldErrors());
      setFormError(err instanceof Error ? err.message : t('failed'));
    }
  };

  const formId = useId();
  return (
    <Dialog
      open
      onClose={onClose}
      title={promo ? t('promoDialogEdit', { code: promo.code }) : t('promoDialogNew')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {promo ? t('save') : t('addPromo')}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="flex flex-col gap-4">
        {formError && (
          <Alert tone="danger" live>
            {formError}
          </Alert>
        )}
        {promo ? (
          <Alert tone="info">
            <span className="font-mono font-semibold">{promo.code}</span> ·{' '}
            {promo.kind === 'PERCENT' ? t('percent', { value: promo.value }) : t('amount', { value: planPrice(promo.value, 'USD') })} ·{' '}
            {promo.durationMonths === null ? t('forever') : t('months', { count: promo.durationMonths })}
            <span className="mt-1 block text-sm">{t('fixedNote')}</span>
          </Alert>
        ) : (
          <>
            <Input
              label={t('codeLabel')}
              hint={t('codeHint')}
              value={v.code}
              onChange={(e) => set('code', e.target.value.toUpperCase())}
              error={errors.code || undefined}
              autoComplete="off"
              spellCheck={false}
              maxLength={30}
              required
            />
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-[15px] font-medium">{t('kindLegend')}</legend>
              <div className="flex flex-wrap gap-4">
                {(['PERCENT', 'AMOUNT'] as const).map((k) => (
                  <label key={k} className="inline-flex min-h-11 items-center gap-2 text-[15px]">
                    <input type="radio" name={kindName} value={k} checked={v.kind === k} onChange={() => set('kind', k)} className="h-4 w-4 accent-[var(--color-brand)]" />
                    {k === 'PERCENT' ? t('kindPercent') : t('kindAmount')}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label={t('valueLabel')} inputMode="decimal" value={v.value} onChange={(e) => set('value', e.target.value)} error={errors.value || undefined} required />
              <Input label={t('durationLabel')} hint={t('durationHint')} type="number" min={1} max={36} value={v.durationMonths} onChange={(e) => set('durationMonths', e.target.value)} error={errors.durationMonths || undefined} />
            </div>
          </>
        )}
        <fieldset className="flex flex-col gap-1">
          <legend className="text-[15px] font-medium">{t('plansLegend')}</legend>
          <p className="mb-1 text-sm text-ink-muted">{t('plansHint')}</p>
          {plans.map((p) => (
            <Checkbox
              key={p.id}
              label={`${p.name} · ${typeName(p.industry)} · ${planPrice(p.priceMinor, p.currency)}`}
              checked={v.planIds.includes(p.id)}
              onChange={(e) => set('planIds', e.target.checked ? [...v.planIds, p.id] : v.planIds.filter((x) => x !== p.id))}
            />
          ))}
          {errors.planIds && <p className="text-sm text-danger">{errors.planIds}</p>}
        </fieldset>
        <p className="-mb-2 text-sm text-ink-muted">{t('datesHint')}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label={t('startsLabel')} type="date" optional={t('optional')} value={v.startsAt} onChange={(e) => set('startsAt', e.target.value)} error={errors.startsAt || undefined} />
          <Input label={t('endsLabel')} type="date" optional={t('optional')} value={v.endsAt} onChange={(e) => set('endsAt', e.target.value)} error={errors.endsAt || undefined} />
        </div>
        <Input label={t('maxLabel')} hint={t('maxHint')} type="number" min={1} value={v.maxRedemptions} onChange={(e) => set('maxRedemptions', e.target.value)} error={errors.maxRedemptions || undefined} wrapperClassName="max-w-56" />
        <Input label={t('descLabel')} hint={t('descHint')} value={v.description} onChange={(e) => set('description', e.target.value)} maxLength={200} />
        <Checkbox label={t('activeCodeLabel')} checked={v.active} onChange={(e) => set('active', e.target.checked)} />
      </form>
    </Dialog>
  );
}
