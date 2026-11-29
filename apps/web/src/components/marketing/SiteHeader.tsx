'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Menu, X } from 'lucide-react';
import { Logo } from '@/components/Logo';
import { LinkButton } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';

/** Sticky marketing menu bar: full links from lg, sign-in buttons from sm, a disclosure menu below lg. */
export function SiteHeader() {
  const t = useTranslations('site');
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const links = [
    { href: '/#solutions', label: t('navSolutions') },
    { href: '/#features', label: t('navFeatures') },
    { href: '/#how', label: t('navHow') },
    { href: '/#demos', label: t('navDemos') },
  ];

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const mq = window.matchMedia('(min-width: 1024px)');
    const onWide = () => mq.matches && setOpen(false);
    document.addEventListener('keydown', onKey);
    mq.addEventListener('change', onWide);
    return () => {
      document.removeEventListener('keydown', onKey);
      mq.removeEventListener('change', onWide);
    };
  }, [open]);

  return (
    <header
      className={cn(
        'sticky top-0 z-40 border-b bg-canvas/90 backdrop-blur supports-[backdrop-filter]:bg-canvas/75',
        scrolled || open ? 'border-line' : 'border-transparent',
      )}
    >
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-4 focus:py-2 focus:shadow">
        {t('skip')}
      </a>
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-5 sm:px-8">
        <Logo />
        <nav aria-label={t('navLabel')} className="hidden flex-1 lg:block">
          <ul className="flex items-center gap-1">
            {links.map((l) => (
              <li key={l.href}>
                <Link href={l.href} className="inline-flex min-h-10 items-center rounded-lg px-3 text-[15px] font-medium text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink">
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <div className="hidden items-center gap-2 sm:flex">
            <LinkButton href="/login" variant="ghost">
              {t('signIn')}
            </LinkButton>
            <LinkButton href="/signup">{t('getStarted')}</LinkButton>
          </div>
          <button
            type="button"
            aria-expanded={open}
            aria-controls="site-menu"
            aria-label={open ? t('closeMenu') : t('openMenu')}
            onClick={() => setOpen((o) => !o)}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-ink hover:bg-surface-muted focus-visible:outline-3 lg:hidden"
          >
            {open ? <X size={22} aria-hidden="true" /> : <Menu size={22} aria-hidden="true" />}
          </button>
        </div>
      </div>
      <div id="site-menu" hidden={!open} className="border-t border-line bg-surface shadow-[var(--shadow-pop)] lg:hidden">
        <nav aria-label={t('navLabel')} className="mx-auto max-w-6xl px-5 py-4 sm:px-8">
          <ul className="flex flex-col">
            {links.map((l) => (
              <li key={l.href}>
                <Link href={l.href} onClick={() => setOpen(false)} className="flex min-h-12 items-center rounded-lg px-3 text-base font-medium text-ink hover:bg-surface-muted">
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-4 grid gap-2 border-t border-line pt-4 sm:hidden">
            <LinkButton href="/signup" size="lg" block>
              {t('getStarted')}
            </LinkButton>
            <LinkButton href="/login" variant="secondary" size="lg" block>
              {t('signIn')}
            </LinkButton>
          </div>
        </nav>
      </div>
    </header>
  );
}
