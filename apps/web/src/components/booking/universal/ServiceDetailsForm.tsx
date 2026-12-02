'use client';
import { useId, useRef, useState, type FormEvent } from 'react';
import { BadgeCheck, CalendarX2, CreditCard } from 'lucide-react';
import { APPROVAL_HOURS, offersOccasions, type Occasion, type Quote } from '@tanco/shared';
import { formatMoney } from '@/lib/format';
import type { PublicService, UniversalCatalog } from '@/lib/types-public';
import { Alert, Button, Checkbox, Input, Textarea } from '@/components/ui';
import { OccasionPicker } from '../OccasionPicker';
import { SubmitReadiness } from '../SubmitReadiness';
import { IntakeFields } from './IntakeFields';
import { initialIntake, intakeIssues, toCustomFields, type IntakeValues } from './lib/intake';
import { usePublicT } from './lib/i18n';
import { paymentTerms } from './lib/price';
import { useServiceLabels } from './lib/useLabels';

export interface ServiceGuestDetails {
  name: string;
  email: string;
  phone: string;
  note: string;
  /** Optional special occasion (birthday, …); only offered for some business types. */
  occasion?: Occasion | null;
  sms: boolean;
  policy: boolean;
  customFields: Record<string, string | number | boolean>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9 ()-]{7,20}$/;

type GuestKey = 'name' | 'email' | 'phone' | 'policy';

/** Guest details + dynamic intake fields + policy acceptance (cancellation, payment, approval). */
export function ServiceDetailsForm({
  catalog,
  service,
  quote,
  submitting,
  serverErrors,
  formError,
  onSubmit,
}: {
  catalog: UniversalCatalog;
  service: PublicService;
  quote: Quote | null;
  submitting: boolean;
  serverErrors: Record<string, string>;
  formError: string | null;
  onSubmit: (d: ServiceGuestDetails) => void;
}) {
  const t = usePublicT('svc.details');
  const tIntake = usePublicT('svc.intake');
  const labels = useServiceLabels();
  const fields = service.intake_fields ?? [];
  const [values, setValues] = useState({ name: '', email: '', phone: '', note: '', sms: false, policy: false });
  const [occasion, setOccasion] = useState<Occasion | null>(null);
  const showOccasion = offersOccasions(catalog.tenant.industry);
  const [intake, setIntake] = useState<IntakeValues>(() => initialIntake(fields));
  const [errors, setErrors] = useState<Partial<Record<GuestKey, string>>>({});
  const [intakeErrors, setIntakeErrors] = useState<Record<string, string | undefined>>({});
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const policyRef = useRef<HTMLInputElement>(null);
  const intakeRefs = useRef<Record<string, HTMLElement | null>>({});

  const set = <K extends keyof typeof values>(k: K, v: (typeof values)[K]) => {
    setValues((s) => ({ ...s, [k]: v }));
    if (k in errors) setErrors((e) => ({ ...e, [k]: undefined }));
  };
  const setField = (k: string, v: string | boolean) => {
    setIntake((s) => ({ ...s, [k]: v }));
    if (intakeErrors[k]) setIntakeErrors((e) => ({ ...e, [k]: undefined }));
  };

  const terms = quote ? paymentTerms(quote) : null;
  const money = (n: number) => formatMoney(n, quote?.currency ?? service.price.currency);

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    const e: Partial<Record<GuestKey, string>> = {};
    if (!values.name.trim()) e.name = t('errors.name');
    if (!values.email.trim() && !values.phone.trim()) e.email = t('errors.contact');
    if (values.email.trim() && !EMAIL_RE.test(values.email.trim())) e.email = t('errors.email');
    if (values.phone.trim() && !PHONE_RE.test(values.phone.trim())) e.phone = t('errors.phone');
    if (values.sms && !values.phone.trim()) e.phone = t('errors.smsPhone');
    if (!values.policy) e.policy = t('errors.policy');
    const issues = intakeIssues(fields, intake);
    const ie: Record<string, string> = {};
    for (const f of fields) {
      const k = issues[f.key];
      if (k) ie[f.key] = tIntake(`errors.${k}`, { label: f.label });
    }
    setErrors(e);
    setIntakeErrors(ie);
    // Focus the first invalid control in visual order.
    const firstGuest = (['name', 'email', 'phone'] as const).find((k) => e[k]);
    if (firstGuest) return ({ name: nameRef, email: emailRef, phone: phoneRef })[firstGuest].current?.focus();
    const firstIntake = fields.find((f) => ie[f.key]);
    if (firstIntake) return intakeRefs.current[firstIntake.key]?.focus();
    if (e.policy) return policyRef.current?.focus();
    onSubmit({ ...values, occasion: showOccasion ? occasion : null, customFields: toCustomFields(fields, intake) });
  };

  const err = (k: GuestKey, server: string) => errors[k] ?? serverErrors[server];

  // What still blocks the booking, in reading order. Format problems (e.g. a mistyped email) surface on submit.
  const readinessId = useId();
  const missing = [
    !values.name.trim() && t('needName'),
    !values.email.trim() && !values.phone.trim() && t('needContact'),
    Object.values(intakeIssues(fields, intake)).includes('required') && t('needIntake'),
    !values.policy && t('needPolicy'),
  ].filter((x): x is string => !!x);
  const mergedIntakeErrors: Record<string, string | undefined> = { ...Object.fromEntries(fields.map((f) => [f.key, serverErrors[`custom_fields.${f.key}`]])), ...Object.fromEntries(Object.entries(intakeErrors).filter(([, v]) => v)) };

  const submitLabel = terms && (terms.kind === 'deposit' || terms.kind === 'full')
    ? t('submitPay', { amount: money(terms.now) })
    : service.requires_approval
      ? t('submitRequest')
      : t('submit');

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-5" aria-labelledby="svc-details-heading">
      <h2 id="svc-details-heading" className="text-lg font-semibold">
        {t('heading')}
      </h2>
      {formError && (
        <Alert tone="danger" live reveal>
          {formError}
        </Alert>
      )}
      <Input ref={nameRef} label={t('name')} name="name" autoComplete="name" required value={values.name} onChange={(e) => set('name', e.target.value)} error={err('name', 'guest.name')} />
      <Input
        ref={emailRef}
        label={t('email')}
        name="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        hint={t('emailHint')}
        value={values.email}
        onChange={(e) => set('email', e.target.value)}
        error={err('email', 'guest.email')}
      />
      <Input
        ref={phoneRef}
        label={t('phone')}
        name="phone"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        optional={t('optionalIfEmail')}
        value={values.phone}
        onChange={(e) => set('phone', e.target.value)}
        error={err('phone', 'guest.phone')}
      />
      <IntakeFields fields={fields} values={intake} errors={mergedIntakeErrors} onChange={setField} refs={intakeRefs} />
      {showOccasion && <OccasionPicker value={occasion} onChange={setOccasion} />}
      <Textarea
        label={t('note')}
        name="note"
        optional={t('optional')}
        hint={t('noteHint')}
        maxLength={500}
        value={values.note}
        onChange={(e) => set('note', e.target.value)}
        error={serverErrors.note}
      />

      <section aria-labelledby="svc-policy-heading" className="flex flex-col gap-3 rounded-2xl bg-surface-muted p-4">
        <h3 id="svc-policy-heading" className="text-[15px] font-semibold">
          {t('policyHeading')}
        </h3>
        <ul className="flex flex-col gap-2 text-sm text-ink">
          <li className="flex gap-2">
            <CalendarX2 size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-accent" />
            <span>{service.cancel_cutoff_minutes > 0 ? t('cancelCutoff', { duration: labels.duration(service.cancel_cutoff_minutes) }) : t('cancelAnytime')}</span>
          </li>
          {terms && (
            <li className="flex gap-2">
              <CreditCard size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-accent" />
              <span>
                {terms.kind === 'deposit'
                  ? t('payDeposit', { now: money(terms.now), later: money(terms.later) })
                  : terms.kind === 'full'
                    ? t('payFull', { now: money(terms.now) })
                    : terms.kind === 'payLater'
                      ? t('payLater', { total: money(terms.total) })
                      : t('payFree')}
                {(terms.kind === 'deposit' || terms.kind === 'full') && <span className="block text-sm text-ink-muted">{t('refundNote')}</span>}
              </span>
            </li>
          )}
          {service.requires_approval && (
            <li className="flex gap-2">
              <BadgeCheck size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-accent" />
              <span>
                {t('approval')}
                <span className="block text-sm text-ink-muted">{t('approvalWithin', { hours: APPROVAL_HOURS })}</span>
              </span>
            </li>
          )}
        </ul>
        {catalog.policy?.text && <p className="text-sm leading-5 text-ink-muted">{catalog.policy.text}</p>}
        <div className="flex flex-col gap-1 border-t border-line pt-2">
          <Checkbox label={t('smsConsent')} checked={values.sms} onChange={(e) => set('sms', e.target.checked)} />
          <Checkbox
            ref={policyRef}
            label={t('policyAccept')}
            required
            checked={values.policy}
            onChange={(e) => set('policy', e.target.checked)}
            error={err('policy', 'policy_accepted')}
          />
        </div>
      </section>

      <div className="flex flex-col gap-2">
        <Button type="submit" variant="accent" size="lg" block loading={submitting} inactive={missing.length > 0} aria-describedby={readinessId}>
          {submitLabel}
        </Button>
        <SubmitReadiness id={readinessId} missing={missing} intro={(items) => t('missingIntro', { items })} ready={t('readyHint')} />
      </div>
    </form>
  );
}
