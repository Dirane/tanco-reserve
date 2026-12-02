import { Bike, CheckCircle2, Minus, Plus } from 'lucide-react';
import { cn } from '@/components/ui/cn';

/**
 * Small, decorative product previews for the landing page (hidden from screen readers: the text next to each one
 * says the same thing). Built from the design tokens so they follow the theme.
 */

export type ModelKind = 'tables' | 'appointments' | 'classes' | 'rentals' | 'stays';

const frame = 'relative flex h-32 items-center justify-center overflow-hidden rounded-xl border border-line bg-surface';

export function ModelVisual({ kind, labels }: { kind: ModelKind; labels: { party: string; table: string; withStaff: string; seatsLeft: string; nights: string } }) {
  return (
    <div aria-hidden="true" className={frame}>
      <div className="absolute inset-0 bg-[radial-gradient(var(--color-line)_1px,transparent_1px)] [background-size:14px_14px] opacity-60" />
      <div className="relative">{VISUALS[kind](labels)}</div>
    </div>
  );
}

const VISUALS: Record<ModelKind, (l: { party: string; table: string; withStaff: string; seatsLeft: string; nights: string }) => React.ReactNode> = {
  tables: (l) => (
    <div className="flex items-center gap-4">
      <div className="grid grid-cols-3 gap-2">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <span key={i} className={cn('h-7 w-7', i % 2 ? 'rounded-full' : 'rounded-md', i === 4 ? 'bg-brand' : 'border-2 border-line-strong bg-surface')} />
        ))}
      </div>
      <span className="rounded-lg bg-ink px-2.5 py-1.5 text-xs font-semibold text-white shadow">
        {l.party}
        <span className="block font-normal text-white/70">{l.table}</span>
      </span>
    </div>
  ),
  appointments: (l) => (
    <div className="flex flex-col items-center gap-2">
      <span className="flex items-center gap-1.5 text-xs font-medium text-ink-muted">
        <span className="h-5 w-5 rounded-full bg-[#3f5b52]" />
        {l.withStaff}
      </span>
      <div className="flex gap-1.5">
        {['9:00', '10:30', '11:15'].map((t, i) => (
          <span key={t} className={cn('tabular rounded-lg px-2.5 py-1.5 text-xs font-semibold', i === 1 ? 'bg-brand text-white' : 'border border-line-strong bg-surface text-ink')}>
            {t}
          </span>
        ))}
      </div>
    </div>
  ),
  classes: (l) => (
    <div className="flex flex-col items-center gap-2.5">
      <div className="grid grid-cols-6 gap-1.5">
        {Array.from({ length: 12 }, (_, i) => (
          <span key={i} className={cn('h-4 w-4 rounded-full', i < 9 ? 'bg-brand' : 'border-2 border-line-strong bg-surface')} />
        ))}
      </div>
      <span className="rounded-full bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success">{l.seatsLeft}</span>
    </div>
  ),
  rentals: () => (
    <div className="flex items-center gap-3">
      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-soft text-brand">
        <Bike size={22} />
      </span>
      <span className="flex items-center gap-2 rounded-xl border border-line-strong bg-surface px-2 py-1.5">
        <Minus size={14} className="text-ink-muted" />
        <span className="tabular w-4 text-center text-sm font-semibold">2</span>
        <Plus size={14} className="text-ink" />
      </span>
      <span className="tabular text-xs font-medium text-ink-muted">2 h</span>
    </div>
  ),
  stays: (l) => (
    <div className="flex flex-col items-center gap-2">
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: 14 }, (_, i) => {
          const inStay = i >= 8 && i <= 11;
          return (
            <span
              key={i}
              className={cn(
                'tabular flex h-6 w-6 items-center justify-center text-[10px]',
                inStay ? 'bg-brand text-white' : 'text-ink-muted',
                i === 8 && 'rounded-l-md',
                i === 11 && 'rounded-r-md',
              )}
            >
              {i + 1}
            </span>
          );
        })}
      </div>
      <span className="text-xs font-semibold text-ink">{l.nights}</span>
    </div>
  ),
};

/** Mini staff dashboard: today's timeline. */
export function DashboardVisual({ labels }: { labels: { today: string; bookings: string; checkedIn: string } }) {
  const rows = [
    { time: '9:00', w: 'w-3/5', tone: 'bg-brand', name: 'AL' },
    { time: '10:30', w: 'w-2/5', tone: 'bg-[#3f5b52]', name: 'JC' },
    { time: '12:00', w: 'w-4/5', tone: 'bg-[#8a3524]', name: 'MR' },
    { time: '14:30', w: 'w-1/2', tone: 'bg-[#2f4740]', name: 'SG' },
  ];
  return (
    <div aria-hidden="true" className="rounded-xl border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold text-ink">{labels.today}</span>
        <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs font-medium text-ink-muted">{labels.bookings}</span>
      </div>
      <ul className="mt-3 flex flex-col gap-2">
        {rows.map((r, i) => (
          <li key={r.time} className="flex items-center gap-3">
            <span className="tabular w-10 text-xs text-ink-subtle">{r.time}</span>
            <span className="relative h-7 flex-1 rounded-md bg-surface-muted">
              <span className={cn('absolute inset-y-0 left-0 flex items-center rounded-md px-2 text-[11px] font-semibold text-white', r.w, r.tone)}>
                {r.name}
                {i === 0 && <CheckCircle2 size={12} className="ml-1" />}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 flex items-center gap-1.5 text-xs font-medium text-success">
        <CheckCircle2 size={14} />
        {labels.checkedIn}
      </p>
    </div>
  );
}

/** Mini payment receipt. */
export function PaymentVisual({ label }: { label: string }) {
  return (
    <div aria-hidden="true" className="flex items-center gap-3 rounded-xl border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-success-soft text-success">
        <CheckCircle2 size={20} />
      </span>
      <span className="flex-1">
        <span className="block text-sm font-semibold text-ink">{label}</span>
        <span className="block text-xs text-ink-muted">•••• 4242</span>
      </span>
      <span className="tabular text-lg font-semibold text-ink">$40.00</span>
    </div>
  );
}

/** Mini phone showing the booking page. */
export function PhoneVisual({ label }: { label: string }) {
  return (
    <div aria-hidden="true" className="mx-auto w-40 rounded-[1.6rem] border-4 border-ink bg-surface p-3 shadow-[var(--shadow-pop)]">
      <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line-strong" />
      <div className="flex items-center gap-2">
        <span className="h-7 w-7 rounded-lg bg-brand" />
        <span className="h-2 w-16 rounded-full bg-line-strong" />
      </div>
      <div className="mt-3 grid grid-cols-3 gap-1.5">
        {['9:00', '9:45', '10:30', '11:15', '1:00', '2:30'].map((t, i) => (
          <span key={t} className={cn('tabular rounded-md py-1 text-center text-[10px] font-semibold', i === 2 ? 'bg-brand text-white' : 'border border-line-strong text-ink')}>
            {t}
          </span>
        ))}
      </div>
      <span className="mt-3 block rounded-md bg-ink py-1.5 text-center text-[10px] font-semibold text-white">{label}</span>
    </div>
  );
}
