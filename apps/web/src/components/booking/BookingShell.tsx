'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { setPublicKey } from '@/lib/api';
import { accentVars } from '@/lib/color';
import { isServiceCatalog } from '@/lib/types-public';
import { useCatalog } from './hooks';
import { parentOrigin } from './universal/lib/embed';

interface EmbedContextValue {
  embed: boolean;
  pk: string | null;
  /** Append ?embed=1&pk=... to internal links while embedded. */
  href: (path: string) => string;
}

const EmbedContext = createContext<EmbedContextValue>({ embed: false, pk: null, href: (p) => p });
export const useEmbed = () => useContext(EmbedContext);

/**
 * Wraps every diner page: applies the restaurant accent colour, sets the widget public key,
 * hides site chrome in embed mode and reports its height to the parent page.
 */
export function BookingShell({
  embed,
  pk,
  slug,
  accent,
  layout = 'narrow',
  children,
}: {
  embed: boolean;
  pk?: string | null;
  slug?: string | null;
  accent?: string | null;
  /** 'wide' for service flows with a side summary; 'auto' widens when the tenant is a service business. */
  layout?: 'narrow' | 'wide' | 'auto';
  children: ReactNode;
}) {
  const t = useTranslations('booking');
  const rootRef = useRef<HTMLDivElement>(null);
  const catalog = useCatalog(slug ?? null);
  const accentColor = accent ?? catalog.data?.restaurant.accent_color ?? null;
  const style = useMemo(() => accentVars(accentColor), [accentColor]);
  const wide = layout === 'wide' || (layout === 'auto' && !!catalog.data && isServiceCatalog(catalog.data));

  // Set synchronously so the very first public request carries the key.
  setPublicKey(pk ?? null);

  const href = useCallback(
    (path: string) => {
      if (!embed) return path;
      const [p, q = ''] = path.split('?');
      const params = new URLSearchParams(q);
      params.set('embed', '1');
      if (pk) params.set('pk', pk);
      return `${p}?${params.toString()}`;
    },
    [embed, pk],
  );

  useEffect(() => {
    if (!embed || typeof window === 'undefined' || window.parent === window) return;
    const el = rootRef.current;
    if (!el) return;
    // Only a height is sent, so '*' is acceptable when the referrer is unknown.
    const targetOrigin = parentOrigin(document.referrer);
    let last = 0;
    const post = () => {
      const height = Math.ceil(el.getBoundingClientRect().height);
      if (height !== last) {
        last = height;
        window.parent.postMessage({ type: 'tanco:resize', height }, targetOrigin);
      }
    };
    const ro = new ResizeObserver(post);
    ro.observe(el);
    post();
    return () => ro.disconnect();
  }, [embed]);

  const value = useMemo(() => ({ embed, pk: pk ?? null, href }), [embed, pk, href]);

  return (
    <EmbedContext.Provider value={value}>
      <div ref={rootRef} style={style as React.CSSProperties} className={embed ? 'bg-surface' : 'min-h-dvh bg-canvas'}>
        {!embed && (
          <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-4 focus:py-2 focus:shadow">
            {t('skipToContent')}
          </a>
        )}
        <main id="main" className={embed ? 'px-4 py-5' : `mx-auto w-full ${wide ? 'max-w-5xl' : 'max-w-2xl'} px-4 pb-16 pt-6 sm:pt-10`}>
          {children}
        </main>
        {!embed && (
          <footer className="pb-8 text-center text-xs text-ink-subtle">
            {t.rich('poweredBy', {
              brand: (chunks) => (
                <Link href="/" className="font-semibold text-ink-muted underline-offset-2 hover:underline">
                  {chunks}
                </Link>
              ),
            })}
          </footer>
        )}
        {embed && (
          <p className="pb-3 text-center text-[11px] text-ink-subtle">
            {t.rich('poweredBy', { brand: (chunks) => <span className="font-semibold">{chunks}</span> })}
          </p>
        )}
      </div>
    </EmbedContext.Provider>
  );
}
