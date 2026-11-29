'use client';
import { useLocale } from 'next-intl';
import { CheckCircle2, Info } from 'lucide-react';

/**
 * Live sentence under a booking's submit button: what is still needed, or that everything is ready.
 * The button points at it with aria-describedby, so screen-reader users hear the same guidance.
 */
export function SubmitReadiness({ id, missing, intro, ready }: { id: string; missing: string[]; intro: (items: string) => string; ready: string }) {
  const locale = useLocale();
  const items = new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(missing);
  return (
    <p id={id} aria-live="polite" className="flex items-start justify-center gap-2 text-center text-sm text-ink-muted">
      {missing.length ? <Info size={16} aria-hidden="true" className="mt-0.5 shrink-0" /> : <CheckCircle2 size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-success" />}
      <span>{missing.length ? intro(items) : ready}</span>
    </p>
  );
}
