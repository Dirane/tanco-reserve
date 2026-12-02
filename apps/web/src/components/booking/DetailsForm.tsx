'use client';
import { useId, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { CalendarDays, Clock, CreditCard, Users } from 'lucide-react';
import { Alert, Button, Checkbox, Input, Textarea } from '@/components/ui';
import { formatDate, formatMoney, formatTime } from '@/lib/format';
import { offersOccasions, type Occasion } from '@tanco/shared';
import type { Catalog, Hold } from '@/lib/types';
import { Countdown } from './Countdown';
import { OccasionPicker } from './OccasionPicker';
import { SubmitReadiness } from './SubmitReadiness';
import { SummaryList } from './SummaryList';

export interface GuestDetails {
  name: string;
  email: string;
  phone: string;
  note: string;
  occasion: Occasion | null;
  policy: boolean;
  sms: boolean;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9 ()-]{7,20}$/;

export function DetailsForm({
  catalog,
  hold,
  submitting,
  serverErrors,
  formError,
  onSubmit,
  onBack,
  onExpire,
}: {
  catalog: Catalog;
  hold: Hold;
  submitting: boolean;
  serverErrors: Record<string, string>;
  formError: string | null;
  onSubmit: (d: GuestDetails) => void;
  onBack: () => void;
  onExpire: () => void;
}) {
  const t = useTranslations('booking.details');
  const zone = catalog.tenant.time_zone;
  const [values, setValues] = useState<GuestDetails>({ name: '', email: '', phone: '', note: '', occasion: null, policy: false, sms: false });
  const [errors, setErrors] = useState<Partial<Record<keyof GuestDetails, string>>>({});
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const policyRef = useRef<HTMLInputElement>(null);

  const set = <K extends keyof GuestDetails>(k: K, v: GuestDetails[K]) => {
    setValues((s) => ({ ...s, [k]: v }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
  };

  const validate = (): typeof errors => {
    const e: typeof errors = {};
    if (!values.name.trim()) e.name = t('errors.name');
    if (!values.email.trim() && !values.phone.trim()) e.email = t('errors.contact');
    if (values.email.trim() && !EMAIL_RE.test(values.email.trim())) e.email = t('errors.email');
    if (values.phone.trim() && !PHONE_RE.test(values.phone.trim())) e.phone = t('errors.phone');
    if (values.sms && !values.phone.trim()) e.phone = t('errors.smsPhone');
    if (!values.policy) e.policy = t('errors.policy');
    return e;
  };

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    const e = validate();
    setErrors(e);
    const first = (['name', 'email', 'phone', 'policy'] as const).find((k) => e[k]);
    if (first) {
      ({ name: nameRef, email: emailRef, phone: phoneRef, policy: policyRef })[first].current?.focus();
      return;
    }
    onSubmit(values);
  };

  const err = (k: keyof GuestDetails, server?: string) => errors[k] ?? (server ? serverErrors[server] : undefined);

  const readinessId = useId();
  const missing = [
    !values.name.trim() && t('needName'),
    !values.email.trim() && !values.phone.trim() && t('needContact'),
    !values.policy && t('needPolicy'),
  ].filter((x): x is string => !!x);

  return (
    <div className="flex flex-col gap-6">
      <div className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold">{t('yourTable')}</h2>
          <Button variant="ghost" size="sm" onClick={onBack}>
            {t('changeTime')}
          </Button>
        </div>
        <SummaryList
          items={[
            { icon: CalendarDays, label: t('date'), value: formatDate(hold.start, zone) },
            { icon: Clock, label: t('time'), value: formatTime(hold.start, zone) },
            { icon: Users, label: t('party'), value: t('guests', { count: hold.party_size }) },
            ...(hold.deposit_required && hold.deposit
              ? [{ icon: CreditCard, label: t('deposit'), value: formatMoney(hold.deposit.amount_minor, hold.deposit.currency) }]
              : []),
          ]}
        />
      </div>

      <Countdown expiresAt={hold.expires_at} onExpire={onExpire} />

      {hold.deposit_required && hold.deposit && (
        <Alert tone="warning" title={t('depositTitle')}>
          {t('depositBody', {
            amount: formatMoney(hold.deposit.amount_minor, hold.deposit.currency),
            hours: Math.round(catalog.rules.cancel_cutoff_minutes / 60),
          })}
        </Alert>
      )}

      {formError && (
        <Alert tone="danger" live reveal>
          {formError}
        </Alert>
      )}

      <form noValidate onSubmit={submit} className="flex flex-col gap-5" aria-labelledby="details-heading">
        <h2 id="details-heading" className="text-lg font-semibold">
          {t('heading')}
        </h2>
        <Input
          ref={nameRef}
          label={t('name')}
          name="name"
          autoComplete="name"
          required
          value={values.name}
          onChange={(e) => set('name', e.target.value)}
          error={err('name', 'guest.name')}
        />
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
        {offersOccasions(catalog.tenant.industry) && <OccasionPicker value={values.occasion} onChange={(o) => set('occasion', o)} />}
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
        <div className="flex flex-col gap-1 rounded-xl bg-surface-muted p-3">
          <Checkbox
            label={t('smsConsent')}
            checked={values.sms}
            onChange={(e) => set('sms', e.target.checked)}
          />
          <Checkbox
            ref={policyRef}
            label={
              <>
                {t('policyAccept')}
                {catalog.policy.text && <span className="mt-1 block text-sm leading-5 text-ink-muted">{catalog.policy.text}</span>}
              </>
            }
            required
            checked={values.policy}
            onChange={(e) => set('policy', e.target.checked)}
            error={err('policy', 'policy_accepted')}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Button type="submit" variant="accent" size="lg" block loading={submitting} inactive={missing.length > 0} aria-describedby={readinessId}>
            {hold.deposit_required ? t('submitDeposit') : t('submit')}
          </Button>
          <SubmitReadiness id={readinessId} missing={missing} intro={(items) => t('missingIntro', { items })} ready={t('readyHint')} />
        </div>
      </form>
    </div>
  );
}
