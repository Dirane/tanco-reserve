import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Logo } from '@/components/Logo';
import { cn } from '@/components/ui/cn';

/**
 * Split layout for sign-in and sign-up: a slim top bar (logo, back link, switch link),
 * the form column, and a brand panel: pinned beside the form from lg, a compact card above it on smaller screens.
 */
export function AuthLayout({
  children,
  aside,
  asideCompact,
  backLabel,
  switchPrompt,
  switchLabel,
  switchHref,
  wide,
}: {
  children: ReactNode;
  aside: ReactNode;
  /** Short version of the brand panel shown above the form on phones and tablets (the full panel is lg+). */
  asideCompact?: ReactNode;
  backLabel: string;
  switchPrompt: string;
  switchLabel: string;
  switchHref: string;
  wide?: boolean;
}) {
  return (
    <div className={cn('grid min-h-dvh bg-canvas', wide ? 'lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]' : 'lg:grid-cols-2')}>
      {/* From lg the panel is pinned to the viewport while the form column scrolls past it.
          The panel itself scrolls only if the window is too short for its content. */}
      <aside aria-hidden="true" className={cn('relative hidden overflow-hidden bg-ink lg:sticky lg:top-0 lg:block lg:h-dvh lg:self-start', wide ? 'lg:order-first' : 'lg:order-last')}>
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_15%,#a3402a_0,transparent_50%),radial-gradient(circle_at_85%_90%,#3f5b52_0,transparent_45%)] opacity-60" />
        <div className="relative flex h-full flex-col overflow-y-auto p-12 text-white xl:p-16">
          <div className="my-auto">{aside}</div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-col">
        <header className="flex items-center justify-between gap-4 px-5 py-4 sm:px-8">
          <Logo />
          <p className="text-[15px] text-ink-muted">
            <span className="hidden sm:inline">{switchPrompt} </span>
            <Link href={switchHref} className="inline-flex min-h-11 items-center font-semibold text-brand underline-offset-4 hover:underline">
              {switchLabel}
            </Link>
          </p>
        </header>
        <main id="main" className={cn('mx-auto flex w-full flex-1 flex-col justify-center px-5 py-8 sm:px-8', wide ? 'max-w-2xl' : 'max-w-md')}>
          {asideCompact && (
            <div className="relative mb-8 overflow-hidden rounded-2xl bg-ink p-5 text-white sm:p-6 lg:hidden">
              <div aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(circle_at_10%_0%,#a3402a_0,transparent_55%),radial-gradient(circle_at_100%_100%,#3f5b52_0,transparent_50%)] opacity-60" />
              <div className="relative">{asideCompact}</div>
            </div>
          )}
          {children}
        </main>
        <footer className="px-5 pb-6 sm:px-8">
          <Link href="/" className="inline-flex min-h-11 items-center gap-2 text-[15px] font-medium text-ink-muted hover:text-ink">
            <ArrowLeft size={16} aria-hidden="true" />
            {backLabel}
          </Link>
        </footer>
      </div>
    </div>
  );
}
