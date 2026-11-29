import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Logo } from '@/components/Logo';
import { cn } from '@/components/ui/cn';

/**
 * Split layout for sign-in and sign-up: a slim top bar (logo, back link, switch link),
 * the form column, and a brand panel that appears from lg.
 */
export function AuthLayout({
  children,
  aside,
  backLabel,
  switchPrompt,
  switchLabel,
  switchHref,
  wide,
}: {
  children: ReactNode;
  aside: ReactNode;
  backLabel: string;
  switchPrompt: string;
  switchLabel: string;
  switchHref: string;
  wide?: boolean;
}) {
  return (
    <div className={cn('grid min-h-dvh bg-canvas', wide ? 'lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]' : 'lg:grid-cols-2')}>
      <aside aria-hidden="true" className={cn('relative hidden overflow-hidden bg-ink lg:block', wide ? 'lg:order-first' : 'lg:order-last')}>
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_15%,#a3402a_0,transparent_50%),radial-gradient(circle_at_85%_90%,#3f5b52_0,transparent_45%)] opacity-60" />
        <div className="sticky top-0 flex h-dvh flex-col justify-center p-12 text-white xl:p-16">{aside}</div>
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
