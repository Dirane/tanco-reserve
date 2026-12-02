'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Menu, X } from 'lucide-react';
import { Logo } from '@/components/Logo';
import { LinkButton } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';

const SECTIONS = ['solutions', 'features', 'how', 'demos', 'pricing'] as const;
type Section = (typeof SECTIONS)[number];

/**
 * The landing-page section currently being read, for highlighting its menu item (scroll-spy).
 * A section counts as current once its top passes just under the sticky header; the hero above the first
 * section has none. At the very bottom of the page the last section wins, even if it is too short to reach
 * the line. Clicking a menu item sets it at once, so the highlight doesn't lag behind smooth scrolling.
 */
function useActiveSection(): [Section | null, (s: Section) => void] {
  const [active, setActive] = useState<Section | null>(null);
  useEffect(() => {
    const els = SECTIONS.map((id) => document.getElementById(id)).filter((e): e is HTMLElement => !!e);
    if (!els.length) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const line = 96; // px below the top of the viewport: header height plus a little reading margin
      let current: Section | null = null;
      for (const el of els) if (el.getBoundingClientRect().top <= line) current = el.id as Section;
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      if (atBottom && window.scrollY > 0) current = els[els.length - 1]!.id as Section;
      setActive(current);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return [active, setActive];
}

/** Sticky marketing menu bar: full links from lg, sign-in buttons from sm, a disclosure menu below lg. */
export function SiteHeader() {
  const t = useTranslations('site');
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [active, setActive] = useActiveSection();
  const links: { id: Section; href: string; label: string }[] = [
    { id: 'solutions', href: '/#solutions', label: t('navSolutions') },
    { id: 'features', href: '/#features', label: t('navFeatures') },
    { id: 'how', href: '/#how', label: t('navHow') },
    { id: 'demos', href: '/#demos', label: t('navDemos') },
    { id: 'pricing', href: '/#pricing', label: t('navPricing') },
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
                <Link
                  href={l.href}
                  onClick={() => setActive(l.id)}
                  aria-current={active === l.id ? 'location' : undefined}
                  className={cn(
                    'relative inline-flex min-h-10 items-center rounded-lg px-3 text-[15px] font-medium transition-colors hover:bg-surface-muted hover:text-ink',
                    'after:absolute after:inset-x-3 after:bottom-1 after:h-0.5 after:rounded-full after:bg-brand after:transition-opacity',
                    active === l.id ? 'text-ink after:opacity-100' : 'text-ink-muted after:opacity-0',
                  )}
                >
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
            <LinkButton href="/get-started">{t('getStarted')}</LinkButton>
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
                <Link
                  href={l.href}
                  onClick={() => {
                    setActive(l.id);
                    setOpen(false);
                  }}
                  aria-current={active === l.id ? 'location' : undefined}
                  className={cn(
                    'flex min-h-12 items-center rounded-lg border-l-[3px] px-3 text-base font-medium hover:bg-surface-muted',
                    active === l.id ? 'border-brand bg-brand-soft/60 text-ink' : 'border-transparent text-ink',
                  )}
                >
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-4 grid gap-2 border-t border-line pt-4 sm:hidden">
            <LinkButton href="/get-started" size="lg" block>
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
