import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { ArrowRight, CalendarCheck2, Code2, CreditCard, Inbox, LayoutDashboard, ShieldCheck, Smartphone, Users } from 'lucide-react';
import { LinkButton } from '@/components/ui/Button';
import { Logo } from '@/components/Logo';

export default async function LandingPage() {
  const t = await getTranslations('landing');
  const features = [
    { icon: Smartphone, title: t('f1Title'), body: t('f1Body') },
    { icon: LayoutDashboard, title: t('f2Title'), body: t('f2Body') },
    { icon: CreditCard, title: t('f3Title'), body: t('f3Body') },
    { icon: Code2, title: t('f4Title'), body: t('f4Body') },
    { icon: Users, title: t('f5Title'), body: t('f5Body') },
    { icon: ShieldCheck, title: t('f6Title'), body: t('f6Body') },
  ];
  const times = ['6:00 PM', '6:15 PM', '6:30 PM', '7:00 PM', '7:15 PM', '8:00 PM'];

  return (
    <div className="min-h-dvh bg-canvas">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
        <Logo />
        <nav aria-label={t('navLabel')} className="flex items-center gap-1 sm:gap-2">
          <Link href="/dev/inbox" className="hidden min-h-11 items-center rounded-xl px-3 text-sm font-medium text-ink-muted hover:bg-surface-muted hover:text-ink sm:inline-flex">
            {t('devInbox')}
          </Link>
          <LinkButton href="/login" variant="secondary" size="sm" className="min-h-11">
            {t('staffLogin')}
          </LinkButton>
        </nav>
      </header>

      <main id="main">
        <section className="mx-auto grid max-w-6xl items-center gap-12 px-5 pb-16 pt-8 lg:grid-cols-[1.1fr_0.9fr] lg:pt-16">
          <div>
            <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-brand/20 bg-brand-soft px-3 py-1 text-sm font-medium text-brand">
              <CalendarCheck2 size={15} aria-hidden="true" />
              {t('eyebrow')}
            </p>
            <h1 className="font-display text-4xl font-semibold leading-[1.08] tracking-tight text-ink sm:text-5xl lg:text-6xl">{t('headline')}</h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-ink-muted">{t('subhead')}</p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <LinkButton href="/bella-trattoria" size="lg">
                {t('tryDemo')}
                <ArrowRight size={18} aria-hidden="true" />
              </LinkButton>
              <LinkButton href="/login" variant="secondary" size="lg">
                <LayoutDashboard size={18} aria-hidden="true" />
                {t('openDashboard')}
              </LinkButton>
            </div>
            <p className="mt-4 text-sm text-ink-subtle">{t('demoCreds')}</p>
          </div>

          {/* Decorative booking preview */}
          <div aria-hidden="true" className="relative mx-auto w-full max-w-sm">
            <div className="absolute -inset-6 -z-0 rounded-[2rem] bg-gradient-to-br from-brand-soft via-canvas to-[#efe6d8]" />
            <div className="relative rounded-3xl border border-line bg-surface p-6 shadow-[var(--shadow-pop)]">
              <div className="flex items-center gap-3">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand font-display text-lg font-semibold text-white">BT</span>
                <div>
                  <p className="font-display text-lg font-semibold">Bella Trattoria</p>
                  <p className="text-xs text-ink-muted">1450 W Randolph St, Chicago</p>
                </div>
              </div>
              <p className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wider text-ink-subtle">{t('previewDinner')}</p>
              <div className="grid grid-cols-3 gap-2">
                {times.map((time, i) => (
                  <span
                    key={time}
                    className={
                      i === 3
                        ? 'tabular rounded-xl bg-brand py-3 text-center text-sm font-semibold text-white'
                        : 'tabular rounded-xl border border-line-strong py-3 text-center text-sm font-semibold'
                    }
                  >
                    {time}
                  </span>
                ))}
              </div>
              <div className="mt-6 rounded-xl bg-surface-muted p-3 text-sm">
                <p className="font-medium">{t('previewHold')}</p>
                <p className="tabular text-ink-muted">6:42</p>
              </div>
            </div>
          </div>
        </section>

        <section aria-labelledby="features-heading" className="border-t border-line bg-surface">
          <div className="mx-auto max-w-6xl px-5 py-16">
            <h2 id="features-heading" className="font-display text-3xl font-semibold">
              {t('featuresTitle')}
            </h2>
            <p className="mt-2 max-w-2xl text-ink-muted">{t('featuresBody')}</p>
            <ul className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {features.map(({ icon: Icon, title, body }) => (
                <li key={title} className="rounded-2xl border border-line bg-canvas p-6">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-soft text-brand">
                    <Icon size={20} aria-hidden="true" />
                  </span>
                  <h3 className="mt-4 text-base font-semibold">{title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">{body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section aria-labelledby="explore-heading" className="mx-auto max-w-6xl px-5 py-16">
          <h2 id="explore-heading" className="font-display text-3xl font-semibold">
            {t('exploreTitle')}
          </h2>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {[
              { href: '/bella-trattoria', icon: CalendarCheck2, title: t('e1Title'), body: t('e1Body') },
              { href: '/login', icon: LayoutDashboard, title: t('e2Title'), body: t('e2Body') },
              { href: '/dev/inbox', icon: Inbox, title: t('e3Title'), body: t('e3Body') },
            ].map(({ href, icon: Icon, title, body }) => (
              <Link key={href} href={href} className="group flex flex-col rounded-2xl border border-line bg-surface p-6 shadow-[var(--shadow-card)] transition-colors hover:border-brand/40">
                <Icon size={22} aria-hidden="true" className="text-brand" />
                <span className="mt-4 flex items-center gap-2 font-semibold">
                  {title}
                  <ArrowRight size={16} aria-hidden="true" className="transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
                </span>
                <span className="mt-1 text-sm text-ink-muted">{body}</span>
              </Link>
            ))}
          </div>
          <p className="mt-6 text-sm text-ink-muted">
            {t('widgetDemo')}{' '}
            <a href="/widget/demo.html" className="font-medium text-brand underline underline-offset-2">
              {t('widgetDemoLink')}
            </a>
          </p>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-5 py-8 text-sm text-ink-subtle sm:flex-row sm:justify-between">
          <span>{t('footer')}</span>
          <span>{t('footerNote')}</span>
        </div>
      </footer>
    </div>
  );
}
