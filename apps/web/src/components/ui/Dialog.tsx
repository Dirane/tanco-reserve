'use client';
import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from './cn';

/**
 * Modal built on the native <dialog> element: focus is trapped, Escape closes,
 * and focus returns to the opener. `variant="drawer"` slides in from the right.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  variant = 'modal',
  size = 'md',
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  variant?: 'modal' | 'drawer';
  /** Modal width: md (default) or lg for editors. */
  size?: 'md' | 'lg';
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const t = useTranslations('common');

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      aria-labelledby="dialog-title"
      className={cn(
        'backdrop:bg-ink/40 backdrop:backdrop-blur-[2px] bg-surface p-0 text-ink shadow-[var(--shadow-pop)]',
        variant === 'drawer'
          ? 'animate-slide-in m-0 ml-auto h-dvh max-h-dvh w-full max-w-[480px] border-l border-line'
          : cn('animate-fade-in m-auto w-[calc(100%-2rem)] rounded-2xl border border-line', size === 'lg' ? 'max-w-2xl' : 'max-w-lg'),
        className,
      )}
    >
      {open && (
        <div className={cn('flex flex-col', variant === 'drawer' ? 'h-full' : 'max-h-[85dvh]')}>
          <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
            <div className="min-w-0">
              <h2 id="dialog-title" className="text-lg font-semibold">
                {title}
              </h2>
              {description && <p className="mt-0.5 text-sm text-ink-muted">{description}</p>}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="-m-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-muted"
              aria-label={t('close')}
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

export function Drawer(props: Omit<Parameters<typeof Dialog>[0], 'variant'>) {
  return <Dialog {...props} variant="drawer" />;
}
