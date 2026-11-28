import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

export function SummaryList({ items }: { items: { icon: LucideIcon; label: string; value: ReactNode; wide?: boolean }[] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
      {items.map(({ icon: Icon, label, value, wide }) => (
        // dt/dd must be direct children of the wrapping div (valid <dl> markup), so the icon is
        // positioned inside the dt instead of a nested layout div.
        <div key={label} className={wide ? 'relative col-span-2 min-w-0 pl-12' : 'relative min-w-0 pl-12'}>
          <dt className="text-xs font-medium uppercase tracking-wide text-ink-subtle">
            <span className="absolute left-0 top-0.5 flex h-9 w-9 items-center justify-center rounded-lg bg-accent-soft text-accent" aria-hidden="true">
              <Icon size={17} />
            </span>
            {label}
          </dt>
          <dd className="text-[15px] font-medium text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
