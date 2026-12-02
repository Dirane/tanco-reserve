import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Logo } from '@/components/Logo';
import { DEMO_BUSINESSES, DEMO_MODE } from './demo-data';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

export async function SiteFooter() {
  const t = await getTranslations('site');
  const cols: { title: string; links: { href: string; label: string; external?: boolean }[] }[] = [
    {
      title: t('colProduct'),
      links: [
        { href: '/#solutions', label: t('navSolutions') },
        { href: '/#features', label: t('navFeatures') },
        { href: '/#how', label: t('navHow') },
      ],
    },
    { title: t('colDemos'), links: DEMO_BUSINESSES.slice(0, 4).map((b) => ({ href: `/${b.slug}`, label: b.name })) },
    {
      title: t('colAccount'),
      links: [
        { href: '/get-started', label: t('getStarted') },
        { href: '/login', label: t('signIn') },
      ],
    },
    {
      title: t('colDevelopers'),
      links: [
        { href: `${API_URL}/docs`, label: t('apiDocs'), external: true },
        { href: '/widget/demo.html', label: t('widgetDemo'), external: true },
        ...(DEMO_MODE ? [{ href: '/dev/inbox', label: t('devInbox') }] : []),
      ],
    },
  ];
  return (
    <footer className="border-t border-line bg-surface">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-14 sm:px-8 lg:grid-cols-[1.4fr_repeat(4,1fr)]">
        <div className="max-w-xs">
          <Logo />
          <p className="mt-3 text-[15px] leading-relaxed text-ink-muted">{t('tagline')}</p>
        </div>
        <div className="grid grid-cols-2 gap-8 sm:grid-cols-4 lg:col-span-4">
          {cols.map((c) => (
            <nav key={c.title} aria-label={c.title}>
              <h2 className="text-sm font-semibold text-ink">{c.title}</h2>
              <ul className="mt-3 flex flex-col gap-1">
                {c.links.map((l) => (
                  <li key={l.href}>
                    {l.external ? (
                      <a href={l.href} className="inline-flex min-h-9 items-center text-[15px] text-ink-muted hover:text-ink hover:underline">
                        {l.label}
                      </a>
                    ) : (
                      <Link href={l.href} className="inline-flex min-h-9 items-center text-[15px] text-ink-muted hover:text-ink hover:underline">
                        {l.label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
      </div>
      <div className="border-t border-line">
        <p className="mx-auto max-w-6xl px-5 py-6 text-sm text-ink-muted sm:px-8">{t('rights', { year: new Date().getFullYear() })}</p>
      </div>
    </footer>
  );
}
