'use client';
import { useEffect, useRef, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import { cn } from './cn';

type Tone = 'info' | 'success' | 'warning' | 'danger';
const styles: Record<Tone, string> = {
  info: 'bg-info-soft border-info/25 text-info',
  success: 'bg-success-soft border-success/25 text-success',
  warning: 'bg-warning-soft border-warning/25 text-warning',
  danger: 'bg-danger-soft border-danger/25 text-danger',
};
const icons = { info: Info, success: CheckCircle2, warning: AlertTriangle, danger: XCircle };

/**
 * `reveal`: scroll the alert into view and move focus to it when it appears or its text changes —
 * for form-level errors that would otherwise sit above the fold after pressing a submit button lower down.
 */
export function Alert({
  tone = 'info',
  title,
  children,
  action,
  className,
  live,
  reveal,
}: {
  tone?: Tone;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
  live?: boolean;
  reveal?: boolean;
}) {
  const Icon = icons[tone];
  const ref = useRef<HTMLDivElement>(null);
  const text = typeof children === 'string' ? children : '';
  useEffect(() => {
    if (!reveal || !ref.current) return;
    ref.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    ref.current.focus({ preventScroll: true });
  }, [reveal, text]);
  return (
    <div
      ref={ref}
      tabIndex={reveal ? -1 : undefined}
      role={live ? (tone === 'danger' ? 'alert' : 'status') : undefined}
      className={cn('flex gap-3 rounded-xl border px-4 py-3 text-sm', reveal && 'scroll-mt-24 outline-none', styles[tone], className)}
    >
      <Icon size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={cn('text-ink', title && 'mt-0.5')}>{children}</div>}
        {action && <div className="mt-2">{action}</div>}
      </div>
    </div>
  );
}
