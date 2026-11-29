'use client';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Timer } from 'lucide-react';
import { cn } from '@/components/ui/cn';

/** Visible hold countdown. Calls onExpire once when it reaches zero. */
export function Countdown({ expiresAt, onExpire, label }: { expiresAt: string; onExpire: () => void; label?: string }) {
  const t = useTranslations('booking.details');
  const [now, setNow] = useState(() => Date.now());
  const end = new Date(expiresAt).getTime();
  const remaining = Math.max(0, Math.floor((end - now) / 1000));

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (remaining === 0) onExpire();
  }, [remaining, onExpire]);

  const mm = Math.floor(remaining / 60);
  const ss = String(remaining % 60).padStart(2, '0');
  const urgent = remaining <= 60;
  // Announce only at a few thresholds so screen readers are not flooded.
  const announce = remaining === 120 || remaining === 60 || remaining === 30 ? t('timeLeftAnnounce', { seconds: remaining }) : '';

  return (
    <div
      className={cn(
        'flex items-center gap-3 rounded-xl border px-4 py-3 text-sm',
        urgent ? 'border-danger/30 bg-danger-soft text-danger' : 'border-accent/20 bg-accent-soft text-ink',
      )}
    >
      <Timer size={18} aria-hidden="true" className={urgent ? 'text-danger' : 'text-accent'} />
      <p className="flex-1">
        {label ?? t('holdNotice')}{' '}
        <span role="timer" aria-label={t('timeLeftLabel')} className="tabular font-semibold">
          {mm}:{ss}
        </span>
      </p>
      <span className="sr-only" aria-live="polite">
        {announce}
      </span>
    </div>
  );
}
