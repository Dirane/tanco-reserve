'use client';
import {
  forwardRef,
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from './cn';

const control =
  'block w-full min-h-11 rounded-xl border bg-surface px-3.5 text-[15px] text-ink placeholder:text-ink-subtle ' +
  'transition-colors focus-visible:outline-3 focus-visible:outline-offset-1 disabled:bg-surface-muted disabled:text-ink-subtle';

function borderFor(error?: string) {
  return error ? 'border-danger' : 'border-line-strong hover:border-ink-subtle';
}

interface FieldShellProps {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  optional?: string;
  className?: string;
  children: ReactNode;
}

export function FieldShell({ id, label, hint, error, optional, className, children }: FieldShellProps) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
        {optional && <span className="ml-1 font-normal text-ink-subtle">({optional})</span>}
      </label>
      {children}
      {hint && !error && (
        <p id={`${id}-hint`} className="text-sm text-ink-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-sm font-medium text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function describedBy(id: string, hint?: ReactNode, error?: string) {
  return [error ? `${id}-error` : null, hint && !error ? `${id}-hint` : null].filter(Boolean).join(' ') || undefined;
}

type Common = { label: ReactNode; hint?: ReactNode; error?: string; optional?: string; wrapperClassName?: string };

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & Common>(function Input(
  { label, hint, error, optional, wrapperClassName, className, id: idProp, ...rest },
  ref,
) {
  const auto = useId();
  const id = idProp ?? auto;
  // Number fields: while focused, show exactly what is typed (even empty), so clearing "2" and typing "3"
  // gives "3", not "03" or "13" from a parent that maps "" to 0 or 1. On blur the stored value shows again.
  const [draft, setDraft] = useState<string | null>(null);
  const numeric = rest.type === 'number';
  const numberProps = numeric
    ? {
        value: draft ?? (rest.value as string | number | undefined) ?? '',
        onFocus: (e: React.FocusEvent<HTMLInputElement>) => {
          setDraft(String(rest.value ?? ''));
          rest.onFocus?.(e);
        },
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
          setDraft(e.target.value);
          rest.onChange?.(e);
        },
        onBlur: (e: React.FocusEvent<HTMLInputElement>) => {
          setDraft(null);
          rest.onBlur?.(e);
        },
      }
    : {};
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} optional={optional} className={wrapperClassName}>
      <input
        ref={ref}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        className={cn(control, borderFor(error), className)}
        {...rest}
        {...numberProps}
      />
    </FieldShell>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & Common>(function Textarea(
  { label, hint, error, optional, wrapperClassName, className, id: idProp, rows = 3, ...rest },
  ref,
) {
  const auto = useId();
  const id = idProp ?? auto;
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} optional={optional} className={wrapperClassName}>
      <textarea
        ref={ref}
        id={id}
        rows={rows}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        className={cn(control, 'py-2.5', borderFor(error), className)}
        {...rest}
      />
    </FieldShell>
  );
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & Common>(function Select(
  { label, hint, error, optional, wrapperClassName, className, id: idProp, children, ...rest },
  ref,
) {
  const auto = useId();
  const id = idProp ?? auto;
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} optional={optional} className={wrapperClassName}>
      <select
        ref={ref}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        className={cn(control, 'appearance-none bg-[length:16px] bg-[right_12px_center] bg-no-repeat pr-10', borderFor(error), className)}
        style={{
          backgroundImage:
            "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%235f564f' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")",
        }}
        {...rest}
      >
        {children}
      </select>
    </FieldShell>
  );
});

export const Checkbox = forwardRef<
  HTMLInputElement,
  Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: ReactNode; error?: string; hint?: ReactNode }
>(function Checkbox({ label, error, hint, id: idProp, className, ...rest }, ref) {
  const auto = useId();
  const id = idProp ?? auto;
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <div className="flex items-start gap-3">
        <span className="flex h-11 w-6 shrink-0 items-center justify-center">
          <input
            ref={ref}
            id={id}
            type="checkbox"
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy(id, hint, error)}
            className="h-5 w-5 cursor-pointer rounded border-line-strong accent-[var(--accent)]"
            {...rest}
          />
        </span>
        <label htmlFor={id} className="cursor-pointer py-2.5 text-[15px] leading-6 text-ink">
          {label}
        </label>
      </div>
      {hint && !error && (
        <p id={`${id}-hint`} className="pl-9 text-sm text-ink-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="pl-9 text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
});

/** Password input with a show/hide toggle (labels passed in so the component stays translation-agnostic). */
export const PasswordInput = forwardRef<
  HTMLInputElement,
  Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & Common & { showLabel: string; hideLabel: string; /** Live feedback under the field (e.g. PasswordStrength); stays visible with an error. */ feedback?: ReactNode }
>(function PasswordInput({ label, hint, error, optional, wrapperClassName, className, id: idProp, showLabel, hideLabel, feedback, ...rest }, ref) {
  const auto = useId();
  const id = idProp ?? auto;
  const [shown, setShown] = useState(false);
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} optional={optional} className={wrapperClassName}>
      <div className="relative">
        <input
          ref={ref}
          id={id}
          type={shown ? 'text' : 'password'}
          aria-invalid={error ? true : undefined}
          aria-describedby={[describedBy(id, hint, error), feedback ? `${id}-feedback` : null].filter(Boolean).join(' ') || undefined}
          className={cn(control, 'pr-12', borderFor(error), className)}
          {...rest}
        />
        <button
          type="button"
          onClick={() => setShown((s) => !s)}
          aria-label={shown ? hideLabel : showLabel}
          aria-pressed={shown}
          aria-controls={id}
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-xl text-ink-muted hover:text-ink focus-visible:outline-3 focus-visible:-outline-offset-2"
        >
          {shown ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
        </button>
      </div>
      {feedback && <div id={`${id}-feedback`}>{feedback}</div>}
    </FieldShell>
  );
});
