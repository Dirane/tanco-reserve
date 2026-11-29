import Link from 'next/link';

export function Logo({ href = '/', compact }: { href?: string; compact?: boolean }) {
  return (
    <Link href={href} className="inline-flex min-h-11 shrink-0 items-center gap-2.5 rounded-lg" aria-label="Tanco Reserve home">
      <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="9" fill="var(--brand)" />
        <path d="M9 11h14M16 11v12" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
        <circle cx="23" cy="22" r="2.2" fill="#f6c9b8" />
      </svg>
      {!compact && (
        <span className="whitespace-nowrap font-display text-lg font-semibold tracking-tight text-ink">
          Tanco <span className="text-brand">Reserve</span>
        </span>
      )}
    </Link>
  );
}
