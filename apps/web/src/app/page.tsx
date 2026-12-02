import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { DEFAULT_PLANS, INDUSTRIES, PLAN_CURRENCY } from '@tanco/shared';
import {
  ArrowRight,
  BedDouble,
  Bell,
  Bike,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  CreditCard,
  LayoutDashboard,
  Rocket,
  Settings2,
  Share2,
  ShieldCheck,
  Smartphone,
  Users,
  Utensils,
} from 'lucide-react';
import { LinkButton } from '@/components/ui/Button';
import { SiteHeader } from '@/components/marketing/SiteHeader';
import { SiteFooter } from '@/components/marketing/SiteFooter';
import { DEMO_BUSINESSES } from '@/components/marketing/demo-data';
import { INDUSTRY_ICONS } from '@/components/dashboard/universal/industries';
import { PlanCard, type PlanInfo } from '@/components/billing/PlanCard';
import { PlanComparison } from '@/components/billing/PlanComparison';
import { DashboardVisual, ModelVisual, PaymentVisual, PhoneVisual, type ModelKind } from '@/components/marketing/visuals';
import { API_URL } from '@/lib/api';

/** The plans for every business type, from the API (prices set by Tanco staff), refreshed every 5 minutes. */
async function loadPlans(): Promise<PlanInfo[]> {
  try {
    const r = await fetch(`${API_URL}/v1/billing/plans`, { next: { revalidate: 300 } });
    if (r.ok) {
      const body = (await r.json()) as { plans: PlanInfo[] };
      if (body.plans.length) return body.plans;
    }
  } catch {
    // API not reachable (e.g. a static build): show the default price list.
  }
  return DEFAULT_PLANS.map((p) => ({ id: `plan_${p.key}`, name: p.name, description: p.description, priceMinor: p.priceMinor, currency: PLAN_CURRENCY, trialDays: 14, features: p.features, includes: p.includes, highlighted: 'highlighted' in p && p.highlighted }));
}

function SectionHeading({ id, title, body, center }: { id: string; title: string; body?: string; center?: boolean }) {
  return (
    <div className={center ? 'mx-auto max-w-2xl text-center' : 'max-w-2xl'}>
      <h2 id={id} className="font-display text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
        {title}
      </h2>
      {body && <p className="mt-3 text-lg leading-relaxed text-ink-muted">{body}</p>}
    </div>
  );
}

/** Decorative product preview for the hero: a customer picking a time and the confirmation that follows. */
function HeroPreview({ t }: { t: (k: 'previewService' | 'previewMeta' | 'previewPick' | 'previewConfirmed' | 'previewConfirmedBody') => string }) {
  const days = [
    ['Mon', '7'],
    ['Tue', '8'],
    ['Wed', '9'],
    ['Thu', '10'],
    ['Fri', '11'],
  ];
  const times = ['9:00', '9:45', '10:30', '11:15', '1:00', '2:30'];
  return (
    <div aria-hidden="true" className="relative mx-auto w-full max-w-md lg:max-w-none">
      <div className="absolute -inset-4 rounded-[2rem] bg-gradient-to-br from-brand-soft via-surface-muted to-canvas sm:-inset-8" />
      <div className="relative rounded-3xl border border-line bg-surface p-5 shadow-[var(--shadow-pop)] sm:p-7">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#3f5b52] font-display text-lg font-semibold text-white">LH</span>
          <div className="min-w-0">
            <p className="truncate font-semibold text-ink">Luxe Hair Studio</p>
            <p className="truncate text-sm text-ink-muted">
              {t('previewService')} · {t('previewMeta')}
            </p>
          </div>
          <span className="ml-auto text-base font-semibold text-ink">$65</span>
        </div>
        <p className="mt-6 text-sm font-semibold text-ink">{t('previewPick')}</p>
        <div className="mt-3 grid grid-cols-5 gap-2">
          {days.map(([d, n], i) => (
            <span
              key={d}
              className={
                i === 1
                  ? 'flex flex-col items-center rounded-xl bg-ink py-2 text-white'
                  : 'flex flex-col items-center rounded-xl border border-line py-2 text-ink'
              }
            >
              <span className="text-xs">{d}</span>
              <span className="tabular text-base font-semibold">{n}</span>
            </span>
          ))}
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {times.map((time, i) => (
            <span
              key={time}
              className={
                i === 2
                  ? 'tabular rounded-xl bg-brand py-2.5 text-center text-sm font-semibold text-white'
                  : 'tabular rounded-xl border border-line-strong py-2.5 text-center text-sm font-medium text-ink'
              }
            >
              {time}
            </span>
          ))}
        </div>
      </div>
      <div className="relative -mt-6 ml-auto mr-4 flex w-fit items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3 shadow-[var(--shadow-pop)] sm:-mr-4">
        <CheckCircle2 size={22} className="text-success" />
        <div>
          <p className="text-sm font-semibold text-ink">{t('previewConfirmed')}</p>
          <p className="text-sm text-ink-muted">{t('previewConfirmedBody')}</p>
        </div>
      </div>
    </div>
  );
}

export default async function LandingPage() {
  const t = await getTranslations('landing');
  const tb = await getTranslations('billing');
  const plans = await loadPlans();
  const ti = await getTranslations('dashboard.industries');

  const models = [
    { icon: Utensils, kind: 'tables' as ModelKind, title: t('m1Title'), body: t('m1Body'), for: t('m1For') },
    { icon: CalendarClock, kind: 'appointments' as ModelKind, title: t('m2Title'), body: t('m2Body'), for: t('m2For') },
    { icon: Users, kind: 'classes' as ModelKind, title: t('m3Title'), body: t('m3Body'), for: t('m3For') },
    { icon: Bike, kind: 'rentals' as ModelKind, title: t('m4Title'), body: t('m4Body'), for: t('m4For') },
    { icon: BedDouble, kind: 'stays' as ModelKind, title: t('m5Title'), body: t('m5Body'), for: t('m5For') },
  ];
  const features = [
    { icon: Smartphone, title: t('f1Title'), body: t('f1Body') },
    { icon: LayoutDashboard, title: t('f2Title'), body: t('f2Body') },
    { icon: CreditCard, title: t('f3Title'), body: t('f3Body') },
    { icon: Bell, title: t('f4Title'), body: t('f4Body') },
    { icon: Code2, title: t('f5Title'), body: t('f5Body') },
    { icon: ShieldCheck, title: t('f6Title'), body: t('f6Body') },
  ];
  const steps = [
    { icon: Rocket, title: t('s1Title'), body: t('s1Body') },
    { icon: Settings2, title: t('s2Title'), body: t('s2Body') },
    { icon: Share2, title: t('s3Title'), body: t('s3Body') },
  ];
  const stats = (['models', 'templates', 'fees', 'setup'] as const).map((k) => ({ value: t(`stats.${k}Value`), label: t(`stats.${k}`) }));
  const vl = {
    party: t('visual.party'),
    table: t('visual.table'),
    withStaff: t('visual.withStaff'),
    seatsLeft: t('visual.seatsLeft'),
    nights: t('visual.nights'),
  };
  const lift = 'transition duration-200 ease-out hover:-translate-y-0.5 hover:shadow-[var(--shadow-pop)] motion-reduce:transition-none motion-reduce:hover:translate-y-0';

  return (
    <div className="min-h-dvh bg-canvas">
      <SiteHeader />

      <main id="main">
        {/* Hero */}
        <section className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] items-center gap-14 px-5 pb-20 pt-10 sm:px-8 sm:pt-16 lg:grid-cols-[1.05fr_0.95fr] lg:pb-28 lg:pt-20">
          <div>
            <p className="text-[15px] font-semibold text-brand">{t('eyebrow')}</p>
            <h1 className="mt-3 font-display text-4xl font-semibold leading-[1.08] tracking-tight text-ink sm:text-5xl lg:text-6xl">{t('headline')}</h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-ink-muted">{t('subhead')}</p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <LinkButton href="/get-started" size="lg">
                {t('ctaPrimary')}
                <ArrowRight size={18} aria-hidden="true" />
              </LinkButton>
              <LinkButton href="#demos" variant="secondary" size="lg">
                {t('ctaSecondary')}
              </LinkButton>
            </div>
            <ul className="mt-8 flex flex-col gap-2 text-[15px] text-ink-muted sm:flex-row sm:flex-wrap sm:gap-x-6">
              {[t('trust1'), t('trust2'), t('trust3')].map((x) => (
                <li key={x} className="flex items-center gap-2">
                  <Check size={18} aria-hidden="true" className="text-success" />
                  {x}
                </li>
              ))}
            </ul>
          </div>
          <HeroPreview t={t} />
        </section>

        {/* Key facts */}
        <section aria-label={t('stats.label')} className="border-y border-line bg-surface">
          <ul className="mx-auto grid max-w-6xl grid-cols-2 divide-line px-5 sm:px-8 md:grid-cols-4 md:divide-x">
            {stats.map((x) => (
              <li key={x.label} className="flex flex-col items-center py-6 text-center md:py-8">
                <span className="font-display text-3xl font-semibold tracking-tight text-ink sm:text-4xl">{x.value}</span>
                <span className="mt-1 text-sm text-ink-muted">{x.label}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* Booking models */}
        <section id="solutions" aria-labelledby="solutions-heading" className="scroll-mt-20">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
            <SectionHeading id="solutions-heading" title={t('modelsTitle')} body={t('modelsBody')} />
            <ul className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {models.map(({ icon: Icon, kind, title, body, for: who }) => (
                <li key={title} className={`flex flex-col rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)] ${lift}`}>
                  <ModelVisual kind={kind} labels={vl} />
                  <div className="flex flex-1 flex-col px-2 pb-1 pt-4">
                    <h3 className="flex items-center gap-2 text-lg font-semibold text-ink">
                      <Icon size={18} aria-hidden="true" className="text-brand" />
                      {title}
                    </h3>
                    <p className="mt-1 text-ink-muted">{body}</p>
                    <p className="mt-3 text-sm font-medium text-ink-subtle">{who}</p>
                  </div>
                </li>
              ))}
              <li className="flex flex-col justify-center rounded-2xl bg-ink p-6 text-white">
                <h3 className="text-lg font-semibold">{t('templatesTitle')}</h3>
                <ul className="mt-4 flex flex-wrap gap-2">
                  {INDUSTRIES.map((ind) => {
                    const Icon = INDUSTRY_ICONS[ind];
                    return (
                      <li key={ind} className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-sm">
                        <Icon size={15} aria-hidden="true" />
                        {ti(`${ind}.name`)}
                      </li>
                    );
                  })}
                </ul>
              </li>
            </ul>
          </div>
        </section>

        {/* Features: a bento grid with two product previews */}
        <section id="features" aria-labelledby="features-heading" className="scroll-mt-20 border-y border-line bg-surface">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
            <SectionHeading id="features-heading" title={t('featuresTitle')} body={t('featuresBody')} />
            <ul className="mt-12 grid gap-5 md:grid-cols-6">
              {/* Three full rows: dashboard (wide) + page, reminders + payments (wide), widget + secure. */}
              {([
                [1, 'md:col-span-4'],
                [0, 'md:col-span-2'],
                [3, 'md:col-span-2'],
                [2, 'md:col-span-4'],
                [4, 'md:col-span-3'],
                [5, 'md:col-span-3'],
              ] as const).map(([i, span]) => {
                const { icon: Icon, title, body } = features[i]!;
                return (
                  <li key={title} className={`flex flex-col rounded-2xl border border-line bg-canvas p-6 ${lift} ${span}`}>
                    <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-soft text-brand">
                      <Icon size={20} aria-hidden="true" />
                    </span>
                    <h3 className="mt-4 text-lg font-semibold text-ink">{title}</h3>
                    <p className="mt-1 text-ink-muted">{body}</p>
                    {i === 1 && (
                      <div className="mt-5">
                        <DashboardVisual labels={{ today: t('visual.today'), bookings: t('visual.bookings'), checkedIn: t('visual.checkedIn') }} />
                      </div>
                    )}
                    {i === 2 && (
                      <div className="mt-5">
                        <PaymentVisual label={t('visual.paid')} />
                      </div>
                    )}
                    {i === 0 && (
                      <div className="mt-6 flex flex-1 items-end justify-center">
                        <PhoneVisual label={t('visual.book')} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        {/* How it works */}
        <section id="how" aria-labelledby="how-heading" className="scroll-mt-20">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
            <SectionHeading id="how-heading" title={t('howTitle')} body={t('howBody')} center />
            <ol className="relative mt-14 grid gap-10 md:grid-cols-3 md:gap-6">
              <span aria-hidden="true" className="absolute left-[16.66%] right-[16.66%] top-7 hidden h-0.5 bg-gradient-to-r from-brand/40 via-brand to-brand/40 md:block" />
              {steps.map((s, i) => (
                <li key={s.title} className="relative flex flex-col items-center text-center">
                  <span className="relative flex h-14 w-14 items-center justify-center rounded-2xl bg-brand text-white shadow-[var(--shadow-pop)]">
                    <s.icon size={24} aria-hidden="true" />
                    <span className="tabular absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full border-2 border-canvas bg-ink text-xs font-semibold text-white" aria-hidden="true">
                      {i + 1}
                    </span>
                  </span>
                  <h3 className="mt-5 text-lg font-semibold text-ink">{s.title}</h3>
                  <p className="mt-1 max-w-xs text-ink-muted">{s.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Live demos: what a customer sees */}
        <section id="demos" aria-labelledby="demos-heading" className="scroll-mt-20 border-t border-line bg-surface">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
            <SectionHeading id="demos-heading" title={t('demosTitle')} body={t('demosBody')} />
            <ul className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {DEMO_BUSINESSES.map(({ slug, name, kind, offer, icon: Icon }) => (
                <li key={slug}>
                  <Link
                    href={`/${slug}`}
                    aria-label={t('demoBook', { name })}
                    className={`group flex h-full items-start gap-4 rounded-2xl border border-line bg-canvas p-5 hover:border-brand/50 focus-visible:outline-3 ${lift}`}
                  >
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
                      <Icon size={20} aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-ink-muted">{kind}</span>
                      <span className="mt-0.5 block font-semibold text-ink">{name}</span>
                      <span className="mt-1 block text-[15px] leading-snug text-ink-muted">{offer}</span>
                    </span>
                    <ArrowRight size={18} aria-hidden="true" className="mt-1 shrink-0 text-ink-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-brand motion-reduce:transition-none" />
                  </Link>
                </li>
              ))}
              <li>
                <Link
                  href="/get-started"
                  className="group flex h-full min-h-28 items-center justify-between gap-4 rounded-2xl border-2 border-dashed border-line-strong p-5 transition-colors hover:border-brand focus-visible:outline-3"
                >
                  <span>
                    <span className="block font-semibold text-ink">{t('demoYoursTitle')}</span>
                    <span className="mt-1 block text-[15px] text-ink-muted">{t('demoYoursBody')}</span>
                  </span>
                  <ArrowRight size={18} aria-hidden="true" className="shrink-0 text-brand transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
                </Link>
              </li>
            </ul>
          </div>
        </section>

        {/* Pricing: flat monthly plans, nothing on top */}
        <section id="pricing" aria-labelledby="pricing-heading" className="scroll-mt-20 border-t border-line">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
            <p className="text-sm font-semibold uppercase tracking-wide text-brand">{tb('pricing.eyebrow')}</p>
            <SectionHeading id="pricing-heading" title={tb('pricing.title')} body={tb('pricing.body')} />
            <ul className="mt-12 grid gap-6 md:grid-cols-3">
              {plans.map((p) => (
                <li key={p.id}>
                  <PlanCard
                    plan={p}
                    hideNoFees
                    footer={
                      <LinkButton href={`/get-started?plan=${encodeURIComponent(p.id)}`} variant={p.highlighted ? 'primary' : 'secondary'} size="lg" block>
                        {p.trialDays > 0 ? tb('startFree') : tb('choose', { plan: p.name })}
                      </LinkButton>
                    }
                  />
                </li>
              ))}
            </ul>
            <details className="group/cmp mt-10 rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-5 font-semibold text-ink [&::-webkit-details-marker]:hidden">
                {tb('compare.title')}
                <ChevronDown size={20} aria-hidden="true" className="shrink-0 text-ink-muted transition-transform duration-200 group-open/cmp:rotate-180 motion-reduce:transition-none" />
              </summary>
              <div className="border-t border-line p-4 sm:p-6">
                <PlanComparison plans={plans} hideHeading />
              </div>
            </details>
            <div className="mx-auto mt-16 max-w-3xl">
              <h3 className="text-center font-display text-2xl font-semibold tracking-tight sm:text-3xl">{tb('pricing.faqTitle')}</h3>
              <div className="mt-6 flex flex-col gap-3">
                {(['fees', 'periods', 'change', 'cancel', 'trial', 'types'] as const).map((k) => (
                  <details key={k} className="group/faq rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)] open:border-brand/40">
                    <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-5 py-3 font-semibold text-ink [&::-webkit-details-marker]:hidden">
                      {tb(`pricing.faq.${k}Q`)}
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-muted text-ink-muted transition-colors group-open/faq:bg-brand group-open/faq:text-white">
                        <ChevronDown size={18} aria-hidden="true" className="transition-transform duration-200 group-open/faq:rotate-180 motion-reduce:transition-none" />
                      </span>
                    </summary>
                    <p className="px-5 pb-5 leading-relaxed text-ink-muted">{tb(`pricing.faq.${k}A`)}</p>
                  </details>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Closing call to action */}
        <section aria-labelledby="cta-heading" className="mx-auto max-w-6xl px-5 pb-20 sm:px-8">
          <div className="flex flex-col items-start gap-6 rounded-3xl bg-ink px-6 py-12 text-white [--focus:#ffffff] sm:px-12 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h2 id="cta-heading" className="font-display text-3xl font-semibold tracking-tight">
                {t('ctaTitle')}
              </h2>
              <p className="mt-2 text-lg text-white/80">{t('ctaBody')}</p>
            </div>
            <div className="flex w-full shrink-0 flex-col gap-3 whitespace-nowrap sm:w-auto sm:flex-row">
              <LinkButton href="/get-started" size="lg">
                {t('ctaPrimary')}
                <ArrowRight size={18} aria-hidden="true" />
              </LinkButton>
              <LinkButton href="/login" size="lg" variant="ghost" className="text-white ring-1 ring-white/40 hover:bg-white/10">
                {t('ctaSignIn')}
              </LinkButton>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
