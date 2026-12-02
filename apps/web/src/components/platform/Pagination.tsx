'use client';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/components/ui';
import { useDT } from '@/components/dashboard/universal/i18n';

export const PAGE_SIZES = [10, 25, 50, 100] as const;

/** Page numbers to show: first, last, the current one and its neighbours, with gaps (null) between. */
export function pageList(page: number, pages: number): (number | null)[] {
  const keep = new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages));
  const sorted = [...keep].sort((a, b) => a - b);
  const out: (number | null)[] = [];
  sorted.forEach((n, i) => {
    if (i > 0 && n - sorted[i - 1]! > 1) out.push(null);
    out.push(n);
  });
  return out;
}

/** "1–25 of 140", previous / next, page numbers and the page size. */
export function Pagination({
  page,
  pageSize,
  total,
  onPage,
  onPageSize,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
  onPageSize?: (n: number) => void;
}) {
  const t = useDT('platform.pager');
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const btn = 'flex min-h-11 min-w-11 items-center justify-center rounded-xl text-sm font-medium transition-colors focus-visible:outline-3';
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-ink-muted" aria-live="polite">
        {t('showing', { from, to, total })}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        {onPageSize && (
          <label className="flex items-center gap-2 text-sm text-ink-muted">
            {t('perPage')}
            <select
              value={pageSize}
              onChange={(e) => onPageSize(Number(e.target.value))}
              className="min-h-11 rounded-xl border border-line-strong bg-surface px-3 text-sm text-ink"
            >
              {PAGE_SIZES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        )}
        {pages > 1 && (
          <nav aria-label={t('label')} className="flex items-center gap-1">
            <button type="button" className={cn(btn, 'border border-line-strong bg-surface disabled:opacity-40')} disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label={t('prev')}>
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            {pageList(page, pages).map((n, i) =>
              n === null ? (
                <span key={`gap-${i}`} className="px-1 text-ink-subtle" aria-hidden="true">
                  …
                </span>
              ) : (
                <button
                  key={n}
                  type="button"
                  aria-label={t('page', { n })}
                  aria-current={n === page ? 'page' : undefined}
                  onClick={() => onPage(n)}
                  className={cn(btn, 'tabular px-2', n === page ? 'bg-brand text-brand-ink' : 'text-ink hover:bg-surface-muted')}
                >
                  {n}
                </button>
              ),
            )}
            <button type="button" className={cn(btn, 'border border-line-strong bg-surface disabled:opacity-40')} disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label={t('next')}>
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </nav>
        )}
      </div>
    </div>
  );
}
