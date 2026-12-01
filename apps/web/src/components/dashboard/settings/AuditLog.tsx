'use client';
import { Fragment, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDown, ScrollText } from 'lucide-react';
import type { AuditEntry } from '@/lib/types';
import { formatDateTime } from '@/lib/format';
import { Card, EmptyState, ErrorState, Select, Skeleton } from '@/components/ui';
import { useAdminQuery, useTenantQuery } from '../hooks';

export function AuditLog() {
  const t = useTranslations('dashboard.settings.audit');
  const [limit, setLimit] = useState(50);
  const [open, setOpen] = useState<string | null>(null);
  const zone = useTenantQuery().data?.timeZone ?? 'UTC';
  const q = useAdminQuery<{ items: AuditEntry[] }>(['audit'], '/v1/admin/audit', { limit });

  return (
    <>
      <div className="mb-4 w-40">
        <Select label={t('show')} value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
          {[50, 100, 200].map((n) => (
            <option key={n} value={n}>
              {t('lastN', { n })}
            </option>
          ))}
        </Select>
      </div>
      <Card>
        {q.isPending ? (
          <Skeleton className="m-4 h-64" />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : q.data.items.length === 0 ? (
          <EmptyState icon={ScrollText} title={t('emptyTitle')} description={t('emptyBody')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-sm">
              <caption className="sr-only">{t('caption')}</caption>
              <thead className="border-b border-line bg-surface-muted text-xs uppercase tracking-wide text-ink-subtle">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-semibold">{t('when')}</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">{t('actor')}</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">{t('action')}</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">{t('entity')}</th>
                  <th scope="col" className="px-4 py-2.5"><span className="sr-only">{t('details')}</span></th>
                </tr>
              </thead>
              <tbody>
                {q.data.items.map((a) => (
                  <Fragment key={a.id}>
                    <tr className="border-b border-line">
                      <td className="whitespace-nowrap px-4 py-2 text-ink-muted">{formatDateTime(a.at, zone)}</td>
                      <td className="px-4 py-2">
                        {a.actorName ?? '—'} <span className="text-xs text-ink-subtle">({a.actorType})</span>
                      </td>
                      <td className="px-4 py-2">
                        <code className="rounded bg-surface-muted px-1.5 py-0.5 text-xs">{a.action}</code>
                      </td>
                      <td className="px-4 py-2 text-ink-muted">
                        {a.entity}
                        {a.entityId ? ` · ${a.entityId.slice(-6)}` : ''}
                      </td>
                      <td className="px-2 py-1 text-right">
                        {(a.before != null || a.after != null) && (
                          <button type="button" aria-expanded={open === a.id} onClick={() => setOpen(open === a.id ? null : a.id)} className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-sm text-ink-muted hover:bg-surface-muted">
                            {t('details')}
                            <ChevronDown size={14} aria-hidden="true" className={open === a.id ? 'rotate-180' : ''} />
                          </button>
                        )}
                      </td>
                    </tr>
                    {open === a.id && (
                      <tr className="border-b border-line bg-canvas">
                        <td colSpan={5} className="px-4 py-3">
                          <div className="grid gap-3 md:grid-cols-2">
                            {(['before', 'after'] as const).map((k) => (
                              <div key={k}>
                                <p className="mb-1 text-xs font-semibold uppercase text-ink-subtle">{t(k)}</p>
                                <pre className="max-h-60 overflow-auto rounded-lg bg-surface p-3 text-xs">{JSON.stringify(a[k], null, 2) ?? 'null'}</pre>
                              </div>
                            ))}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
