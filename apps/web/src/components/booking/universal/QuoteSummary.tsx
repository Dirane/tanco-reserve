'use client';
import { useId, useState, type ReactNode } from 'react';
import { ArrowRight, ChevronUp, Receipt } from 'lucide-react';
import type { Quote } from '@tanco/shared';
import { formatMoney } from '@/lib/format';
import type { PublicService } from '@/lib/types-public';
import { Button, cn } from '@/components/ui';
import { usePublicT } from './lib/i18n';
import { paymentTerms } from './lib/price';
import type { Selection } from './lib/selection';

/** Itemised quote: lines, tax, total, due now and balance. */
export function QuoteBreakdown({ quote, compact }: { quote: Quote; compact?: boolean }) {
  const t = usePublicT('svc.quote');
  const money = (n: number) => formatMoney(n, quote.currency);
  const terms = paymentTerms(quote);
  return (
    <dl className={cn('tabular flex flex-col gap-1.5 text-sm', compact && 'text-sm')}>
      {quote.lines.map((l, i) => (
        <Row key={`${l.label}-${i}`} label={l.quantity > 1 && l.unit_minor > 0 ? t('line', { label: l.label, unit: money(l.unit_minor) }) : l.label} value={money(l.amount_minor)} />
      ))}
      {quote.tax_minor > 0 && <Row label={t('tax')} value={money(quote.tax_minor)} />}
      <Row label={t('total')} value={money(quote.total_minor)} strong />
      {terms.kind === 'deposit' && (
        <>
          <Row label={t('dueNow')} value={money(terms.now)} accent />
          <Row label={t('balance')} value={money(terms.later)} />
        </>
      )}
      {terms.kind === 'full' && <Row label={t('dueNow')} value={money(terms.now)} accent />}
      {terms.kind === 'payLater' && <Row label={t('payOnArrival')} value={money(terms.total)} />}
    </dl>
  );
}

function Row({ label, value, strong, accent }: { label: ReactNode; value: string; strong?: boolean; accent?: boolean }) {
  return (
    <div className={cn('flex items-baseline justify-between gap-3', strong && 'mt-1 border-t border-line pt-2 text-[15px] font-semibold', accent && 'font-semibold text-accent')}>
      <dt className={cn(!strong && !accent && 'text-ink-muted')}>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function SelectionLines({ selection, service }: { selection: Selection | null; service: PublicService }) {
  const t = usePublicT('svc.summary');
  return (
    <div className="flex flex-col gap-1">
      <p className="font-semibold text-ink">{service.name}</p>
      {selection ? (
        <>
          <p className="text-sm text-ink">{selection.when}</p>
          {selection.detail && <p className="text-sm text-ink-muted">{selection.detail}</p>}
          {selection.staff && <p className="text-sm text-ink-muted">{t('with', { name: selection.staff })}</p>}
        </>
      ) : (
        <p className="text-sm text-ink-muted">{t('nothingYet')}</p>
      )}
    </div>
  );
}

/**
 * Live summary: a sticky side panel on large screens, a sticky bottom bar (expandable) on phones.
 * Totals are announced politely when the selection changes.
 */
export function QuoteSummary({
  service,
  selection,
  quote,
  onContinue,
  continuing,
  continueLabel,
  children,
}: {
  service: PublicService;
  selection: Selection | null;
  quote: Quote | null;
  onContinue?: () => void;
  continuing?: boolean;
  continueLabel?: string;
  children?: ReactNode;
}) {
  const t = usePublicT('svc.summary');
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const total = quote ? formatMoney(quote.total_minor, quote.currency) : null;
  const dueNow = quote && quote.due_now_minor > 0 ? formatMoney(quote.due_now_minor, quote.currency) : null;
  const announce = selection ? [selection.announce.replace(/\.$/, ''), total ? t('totalAnnounce', { total }) : '', dueNow ? t('dueNowAnnounce', { amount: dueNow }) : ''].filter(Boolean).join('. ') : '';
  const cta = onContinue ? (
    <Button variant="accent" size="lg" block onClick={onContinue} disabled={!selection} loading={continuing}>
      {continueLabel ?? t('continue')}
      <ArrowRight size={18} aria-hidden="true" />
    </Button>
  ) : null;

  return (
    <>
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announce}
      </p>
      {/* Desktop side panel */}
      <aside aria-label={t('label')} className="hidden lg:block">
        <div className="sticky top-20 flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <Receipt size={18} aria-hidden="true" className="text-accent" />
            {t('title')}
          </h2>
          <SelectionLines selection={selection} service={service} />
          {quote && selection && <QuoteBreakdown quote={quote} />}
          {children}
          {cta}
          {cta && !selection && <p className="text-center text-sm text-ink-muted">{t(service.model === 'NIGHTLY_STAY' ? 'chooseFirstStay' : service.model === 'CAPACITY_SESSION' ? 'chooseFirstSession' : 'chooseFirst')}</p>}
        </div>
      </aside>
      {/* Phone bottom bar */}
      <div className="sticky bottom-0 z-20 -mx-4 border-t border-line bg-surface/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-4px_16px_rgb(31_26_23/0.08)] backdrop-blur lg:hidden">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((o) => !o)}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg text-left focus-visible:outline-3 focus-visible:outline-offset-2"
          >
            <ChevronUp size={18} aria-hidden="true" className={cn('shrink-0 transition-transform motion-reduce:transition-none', !open && 'rotate-180')} />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{selection ? selection.when : service.name}</span>
              <span className="tabular block text-sm text-ink-muted">
                {total ? (dueNow ? t('barTotalDue', { total, due: dueNow }) : t('barTotal', { total })) : t('nothingYet')}
              </span>
            </span>
            <span className="sr-only">{open ? t('hideDetails') : t('showDetails')}</span>
          </button>
          {onContinue && (
            <div className="shrink-0">
              <Button variant="accent" onClick={onContinue} disabled={!selection} loading={continuing}>
                {continueLabel ?? t('continue')}
              </Button>
            </div>
          )}
        </div>
        <div id={panelId} hidden={!open} className="mt-3 flex flex-col gap-3 border-t border-line pt-3">
          <SelectionLines selection={selection} service={service} />
          {quote && selection && <QuoteBreakdown quote={quote} compact />}
          {children}
        </div>
      </div>
    </>
  );
}
