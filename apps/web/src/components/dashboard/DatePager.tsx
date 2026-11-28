'use client';
import { useTranslations } from 'next-intl';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays, formatLongDate } from '@/lib/format';
import { Button } from '@/components/ui';

export function DatePager({ date, today, onChange }: { date: string; today: string; onChange: (d: string) => void }) {
  const t = useTranslations('dashboard.datePager');
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center rounded-xl border border-line-strong bg-surface">
        <button type="button" onClick={() => onChange(addDays(date, -1))} className="flex h-11 w-11 items-center justify-center rounded-l-xl hover:bg-surface-muted" aria-label={t('prev')}>
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
        <label className="flex items-center">
          <span className="sr-only">{t('date')}</span>
          <input type="date" value={date} onChange={(e) => e.target.value && onChange(e.target.value)} className="h-11 border-x border-line bg-transparent px-2 text-[15px]" />
        </label>
        <button type="button" onClick={() => onChange(addDays(date, 1))} className="flex h-11 w-11 items-center justify-center rounded-r-xl hover:bg-surface-muted" aria-label={t('next')}>
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </div>
      {date !== today && (
        <Button variant="secondary" onClick={() => onChange(today)}>
          {t('today')}
        </Button>
      )}
      <span className="text-sm font-medium text-ink-muted">{formatLongDate(date)}</span>
    </div>
  );
}
