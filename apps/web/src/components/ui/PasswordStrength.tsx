'use client';
import { Check, Circle, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { checkPassword, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, type PasswordIssue } from '@tanco/shared';
import { cn } from './cn';

const GUESSABLE = ['common', 'repetitive', 'sequence'] as const;
type Guessable = (typeof GUESSABLE)[number];
const isGuessable = (i: PasswordIssue): i is Guessable => (GUESSABLE as readonly string[]).includes(i);
const LEVELS = ['tooShort', 'weak', 'good', 'strong', 'veryStrong'] as const;
const BAR = ['bg-line-strong', 'bg-danger', 'bg-info', 'bg-success', 'bg-success'];
const TEXT = ['text-ink-muted', 'text-danger', 'text-info', 'text-success', 'text-success'];

/**
 * Live feedback for a new password: a strength meter and the policy as a checklist (same rules the API
 * enforces, from @tanco/shared). `context` = email / names typed in the same form, which may not make up the password.
 */
export function PasswordStrength({ password, context = [], className }: { password: string; context?: (string | null | undefined)[]; className?: string }) {
  const t = useTranslations('password');
  const r = checkPassword(password, context);
  const started = password.length > 0;
  const guessable = r.issues.find(isGuessable);
  const tooLong = r.issues.includes('too_long');
  const showPersonal = context.some((c) => !!c?.trim());

  const rules: { key: string; state: 'todo' | 'met' | 'failed'; label: string }[] = [
    {
      key: 'length',
      state: !started ? 'todo' : r.length >= PASSWORD_MIN_LENGTH && !tooLong ? 'met' : tooLong ? 'failed' : 'todo',
      label: tooLong ? t('ruleTooLong', { max: PASSWORD_MAX_LENGTH }) : t('ruleLength', { min: PASSWORD_MIN_LENGTH, count: r.length }),
    },
    {
      key: 'guess',
      state: !started ? 'todo' : guessable ? 'failed' : 'met',
      label: guessable ? t(`issue.${guessable}`) : t('ruleGuess'),
    },
  ];
  if (showPersonal)
    rules.push({ key: 'personal', state: !started ? 'todo' : r.issues.includes('personal') ? 'failed' : 'met', label: t('rulePersonal') });

  return (
    <div className={cn('flex flex-col gap-2 text-sm', className)}>
      <div className="flex items-center gap-3">
        <div className="flex flex-1 gap-1" aria-hidden="true">
          {[1, 2, 3, 4].map((n) => (
            <span key={n} className={cn('h-1.5 flex-1 rounded-full transition-colors', started && r.score >= n ? BAR[r.score] : 'bg-line')} />
          ))}
        </div>
        <span className={cn('min-w-24 text-right font-medium', started ? TEXT[r.score] : 'text-ink-subtle')} aria-live="polite">
          {started ? t('strength', { level: t(`level.${LEVELS[r.score]}`) }) : t('strength', { level: '—' })}
        </span>
      </div>
      <ul className="flex flex-col gap-1">
        {rules.map((rule) => (
          <li key={rule.key} className={cn('flex items-start gap-2', rule.state === 'met' ? 'text-success' : rule.state === 'failed' ? 'text-danger' : 'text-ink-muted')}>
            {rule.state === 'met' ? <Check size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> : rule.state === 'failed' ? <X size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> : <Circle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />}
            <span>
              {rule.label}
              <span className="sr-only"> — {t(rule.state === 'met' ? 'met' : 'notMet')}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="text-ink-muted">{t('tip')}</p>
    </div>
  );
}
