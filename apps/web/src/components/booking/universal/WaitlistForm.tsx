'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ListPlus, X } from 'lucide-react';
import { apiFetch, isApiError } from '@/lib/api';
import { formatLongDate } from '@/lib/format';
import type { PublicService, UniversalCatalog, WaitlistJoinResponse } from '@/lib/types-public';
import { Alert, Button, Input, LinkButton, Textarea } from '@/components/ui';
import { useEmbed } from '../BookingShell';
import type { WaitlistContext } from './ServiceSlotPicker';
import { usePublicT } from './lib/i18n';
import { useServiceLabels } from './lib/useLabels';
import { waitlistBody } from './lib/bodies';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9 ()-]{7,20}$/;

export function WaitlistForm({ catalog, service, ctx, onClose }: { catalog: UniversalCatalog; service: PublicService; ctx: WaitlistContext; onClose: () => void }) {
  const t = usePublicT('svc.waitlist');
  const labels = useServiceLabels();
  const { href } = useEmbed();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [v, setV] = useState({ name: '', email: '', phone: '', from: '', to: '', note: '' });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<WaitlistJoinResponse | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const showTimes = !ctx.sessionId && (service.model === 'TIME_SLOT' || service.model === 'RESOURCE_WINDOW');

  useEffect(() => headingRef.current?.focus(), []);

  const set = (k: keyof typeof v, val: string) => {
    setV((s) => ({ ...s, [k]: val }));
    setErrors((e) => ({ ...e, [k]: undefined }));
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    const e: Record<string, string> = {};
    if (!v.name.trim()) e.name = t('errors.name');
    if (!v.email.trim() && !v.phone.trim()) e.email = t('errors.contact');
    else if (v.email.trim() && !EMAIL_RE.test(v.email.trim())) e.email = t('errors.email');
    if (v.phone.trim() && !PHONE_RE.test(v.phone.trim())) e.phone = t('errors.phone');
    if (v.from && v.to && v.from >= v.to) e.to = t('errors.range');
    setErrors(e);
    if (e.name) return nameRef.current?.focus();
    if (e.email) return emailRef.current?.focus();
    if (Object.keys(e).length) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<WaitlistJoinResponse>('/v1/public/waitlist', { method: 'POST', body: waitlistBody(catalog.restaurant.slug, service, ctx, v) });
      setDone(res);
    } catch (err) {
      if (isApiError(err, 'VALIDATION_ERROR')) {
        const fe = err.fieldErrors();
        setErrors({ name: fe['guest.name'], email: fe['guest.email'] ?? fe.guest, phone: fe['guest.phone'], to: fe.preferred_to });
      }
      setError(err instanceof Error ? err.message : t('errors.generic'));
    } finally {
      setBusy(false);
    }
  };

  const when = ctx.sessionLabel ?? formatLongDate(ctx.date);

  return (
    <section aria-labelledby="waitlist-heading" className="rounded-2xl border border-accent/30 bg-surface p-5 shadow-[var(--shadow-card)]">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 id="waitlist-heading" ref={headingRef} tabIndex={-1} className="flex items-center gap-2 text-lg font-semibold outline-none">
            <ListPlus size={20} aria-hidden="true" className="text-accent" />
            {t('title')}
          </h2>
          <p className="mt-1 text-sm text-ink-muted">{t('for', { service: service.name, when, quantity: labels.quantity(service.model, ctx.quantity) })}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose} aria-label={t('close')}>
          <X size={18} aria-hidden="true" />
        </Button>
      </div>
      {done ? (
        <div className="flex flex-col gap-3">
          <Alert tone="success" title={t('joinedTitle')} live>
            {done.position ? t('joinedPosition', { position: done.position }) : t('joinedBody')}
            <span className="mt-1 block">{t('reference', { reference: done.reference })}</span>
          </Alert>
          <LinkButton href={href(`/${catalog.restaurant.slug}/waitlist/${encodeURIComponent(done.token)}`)} variant="secondary">
            {t('viewStatus')}
          </LinkButton>
        </div>
      ) : (
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          <p className="text-sm text-ink">{t('explain')}</p>
          {error && (
            <Alert tone="danger" live>
              {error}
            </Alert>
          )}
          <Input ref={nameRef} label={t('name')} autoComplete="name" required value={v.name} onChange={(e) => set('name', e.target.value)} error={errors.name} />
          <Input ref={emailRef} label={t('email')} type="email" autoComplete="email" value={v.email} onChange={(e) => set('email', e.target.value)} error={errors.email} hint={t('emailHint')} />
          <Input label={t('phone')} type="tel" autoComplete="tel" optional={t('optionalIfEmail')} value={v.phone} onChange={(e) => set('phone', e.target.value)} error={errors.phone} />
          {showTimes && (
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('from')} type="time" optional={t('optional')} value={v.from} onChange={(e) => set('from', e.target.value)} />
              <Input label={t('to')} type="time" optional={t('optional')} value={v.to} onChange={(e) => set('to', e.target.value)} error={errors.to} />
            </div>
          )}
          <Textarea label={t('note')} optional={t('optional')} maxLength={500} value={v.note} onChange={(e) => set('note', e.target.value)} />
          <Button type="submit" variant="accent" loading={busy} block>
            {t('submit')}
          </Button>
        </form>
      )}
    </section>
  );
}
