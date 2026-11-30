import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from './cn';

/** `headingLevel` makes the title a real heading (e.g. 1 when the empty state is the whole page). */
export function EmptyState({ icon: Icon, title, description, action, className, headingLevel }: { icon?: LucideIcon; title: ReactNode; description?: ReactNode; action?: ReactNode; className?: string; headingLevel?: 1 | 2 | 3 }) {
  const Title = headingLevel ? (`h${headingLevel}` as const) : 'p';
  return (
    <div className={cn('flex flex-col items-center justify-center gap-2 px-6 py-12 text-center', className)}>
      {Icon && (
        <span className="mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-surface-muted text-ink-muted">
          <Icon size={22} aria-hidden="true" />
        </span>
      )}
      <Title className="text-base font-semibold text-ink">{title}</Title>
      {description && <p className="max-w-sm text-sm text-ink-muted">{description}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}
