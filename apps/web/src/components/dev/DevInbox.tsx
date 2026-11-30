'use client';
import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Download, Inbox, Mail, MessageSquare, Paperclip, Pause, Play, RefreshCw, Trash2, Webhook } from 'lucide-react';
import { DateTime } from 'luxon';
import { apiFetch } from '@/lib/api';
import type { InboxItem } from '@/lib/types';
import { Logo } from '@/components/Logo';
import { Badge, Button, EmptyState, ErrorState, SimulatedBadge, Skeleton, cn, useToast } from '@/components/ui';

type Channel = 'all' | 'email' | 'sms' | 'webhook';

export function DevInbox({ initialChannel }: { initialChannel: Channel }) {
  const t = useTranslations('devInbox');
  const toast = useToast();
  const qc = useQueryClient();
  const [channel, setChannel] = useState<Channel>(initialChannel);
  const [to, setTo] = useState('');
  const [auto, setAuto] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);

  const q = useQuery({
    queryKey: ['dev-inbox', channel, to.trim()],
    queryFn: ({ signal }) =>
      apiFetch<{ items: InboxItem[] }>('/v1/dev/inbox', { query: { channel: channel === 'all' ? undefined : channel, q: to.trim() || undefined, limit: 100 }, signal }),
    refetchInterval: auto ? 4000 : false,
    placeholderData: (prev) => prev,
  });
  const items = useMemo(() => q.data?.items ?? [], [q.data]);
  const selected = items.find((i) => i.id === selectedId) ?? null;

  const clear = async () => {
    setClearing(true);
    try {
      await apiFetch('/v1/dev/inbox', { method: 'DELETE' });
      setSelectedId(null);
      setConfirmClear(false);
      await qc.invalidateQueries({ queryKey: ['dev-inbox'] });
      toast.show(t('cleared'));
    } catch (e) {
      toast.show(e instanceof Error ? e.message : t('clearFailed'), 'error');
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col bg-canvas md:h-dvh">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
          <Logo compact />
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <Inbox size={20} aria-hidden="true" className="text-brand" />
            {t('title')}
          </h1>
          <SimulatedBadge large />
          <p className="hidden text-sm text-ink-muted lg:block">{t('subtitle')}</p>
          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" onClick={() => setAuto((a) => !a)} aria-pressed={auto}>
              {auto ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
              <span className="hidden sm:inline">{auto ? t('autoOn') : t('autoOff')}</span>
            </Button>
            <Button variant="ghost" onClick={() => q.refetch()} aria-label={t('refresh')}>
              <RefreshCw size={16} aria-hidden="true" className={q.isFetching ? 'animate-spin motion-reduce:animate-none' : ''} />
            </Button>
            {confirmClear ? (
              <div className="flex items-center gap-2" role="group" aria-label={t('confirmClear')}>
                <span className="text-sm font-medium">{t('confirmClear')}</span>
                <Button variant="danger" size="sm" className="min-h-10" loading={clearing} onClick={clear}>
                  {t('yesClear')}
                </Button>
                <Button variant="ghost" size="sm" className="min-h-10" onClick={() => setConfirmClear(false)}>
                  {t('cancel')}
                </Button>
              </div>
            ) : (
              <Button variant="secondary" onClick={() => setConfirmClear(true)} disabled={items.length === 0}>
                <Trash2 size={16} aria-hidden="true" />
                {t('clear')}
              </Button>
            )}
          </div>
        </div>
      </header>

      <main id="main" className="mx-auto grid w-full max-w-7xl flex-1 gap-0 md:min-h-0 md:grid-cols-[380px_minmax(0,1fr)] md:overflow-hidden">
        <section aria-label={t('listLabel')} className={cn('flex min-h-0 flex-col border-line bg-surface md:border-r', selected && 'hidden md:flex')}>
          <div className="flex flex-col gap-3 border-b border-line p-3">
            <div role="group" aria-label={t('channel')} className="flex gap-1 rounded-xl bg-surface-muted p-1">
              {(['all', 'email', 'sms', 'webhook'] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={channel === c}
                  onClick={() => setChannel(c)}
                  className={cn('min-h-10 flex-1 rounded-lg text-sm font-medium', channel === c ? 'bg-surface shadow-sm' : 'text-ink-muted hover:text-ink')}
                >
                  {t(`channels.${c}`)}
                </button>
              ))}
            </div>
            <label>
              <span className="sr-only">{t('filterTo')}</span>
              <input
                type="search"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder={t('filterTo')}
                className="min-h-11 w-full rounded-xl border border-line-strong bg-surface px-3 text-[15px]"
              />
            </label>
          </div>
          <div className="flex-1 overflow-y-auto" aria-live="polite" aria-busy={q.isPending}>
            {q.isPending ? (
              <div className="flex flex-col gap-2 p-3">
                {Array.from({ length: 6 }, (_, i) => (
                  <Skeleton key={i} className="h-16" />
                ))}
              </div>
            ) : q.isError ? (
              <ErrorState error={q.error} onRetry={() => q.refetch()} title={t('error')} />
            ) : items.length === 0 ? (
              <EmptyState icon={Inbox} title={t('emptyTitle')} description={t('emptyBody')} />
            ) : (
              <ul>
                {items.map((m) => {
                  const Icon = m.channel === 'sms' ? MessageSquare : m.channel === 'webhook' ? Webhook : Mail;
                  return (
                    <li key={m.id} className="border-b border-line">
                      <button
                        type="button"
                        onClick={() => setSelectedId(m.id)}
                        aria-current={selectedId === m.id ? 'true' : undefined}
                        className={cn('flex w-full gap-3 px-4 py-3 text-left hover:bg-canvas', selectedId === m.id && 'bg-brand-soft/60')}
                      >
                        <Icon size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-ink-muted" />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline justify-between gap-2">
                            <span className="truncate text-sm font-semibold">{m.to}</span>
                            <span className="shrink-0 text-xs text-ink-subtle">{DateTime.fromISO(m.created_at).toRelative()}</span>
                          </span>
                          <span className="block truncate text-sm">{m.subject ?? m.body ?? ''}</span>
                          {m.subject && m.body && <span className="block truncate text-xs text-ink-muted">{m.body}</span>}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        <section aria-label={t('detailLabel')} className={cn('min-w-0 flex-col md:min-h-0 md:overflow-y-auto', selected ? 'flex' : 'hidden md:flex')}>
          {selected ? (
            <MessageView item={selected} onBack={() => setSelectedId(null)} />
          ) : (
            <EmptyState icon={Mail} title={t('selectTitle')} description={t('selectBody')} className="my-auto" />
          )}
        </section>
      </main>
    </div>
  );
}

function MessageView({ item, onBack }: { item: InboxItem; onBack: () => void }) {
  const t = useTranslations('devInbox');
  const [view, setView] = useState<'html' | 'text'>(item.html ? 'html' : 'text');
  return (
    <div className="flex flex-1 flex-col">
      <div className="border-b border-line bg-surface px-4 py-3 sm:px-6">
        <Button variant="ghost" size="sm" className="-ml-2 mb-1 md:hidden" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          {t('back')}
        </Button>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={item.channel === 'sms' ? 'info' : 'brand'}>{item.channel.toUpperCase()}</Badge>
          {item.channel === 'webhook' ? (
            <Badge tone={item.status === 'SIGNATURE_INVALID' ? 'danger' : 'success'}>{t(item.status === 'SIGNATURE_INVALID' ? 'signatureInvalid' : 'signatureValid')}</Badge>
          ) : (
            <Badge>{item.status}</Badge>
          )}
          <SimulatedBadge />
        </div>
        <h2 className="mt-2 text-lg font-semibold">{item.subject ?? t('noSubject')}</h2>
        <p className="text-sm text-ink-muted">
          {t('to')}: <span className="font-medium text-ink">{item.to}</span> · {DateTime.fromISO(item.created_at).toFormat('ccc d LLL, HH:mm:ss')}
        </p>
        {!!item.attachments?.length && (
          <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label={t('attachments')}>
            <span className="flex items-center gap-1 text-sm text-ink-muted">
              <Paperclip size={14} aria-hidden="true" />
              {t('attachments')}
            </span>
            {item.attachments.map((f) => (
              <Button key={f.filename} size="sm" variant="secondary" onClick={() => download(f)} aria-label={t('download', { name: f.filename })}>
                <Download size={14} aria-hidden="true" />
                {f.filename}
              </Button>
            ))}
          </div>
        )}
        {item.html && (
          <div role="group" aria-label={t('format')} className="mt-3 flex gap-1">
            {(['html', 'text'] as const).map((v) => (
              <Button key={v} size="sm" variant={view === v ? 'subtle' : 'ghost'} aria-pressed={view === v} onClick={() => setView(v)}>
                {t(`views.${v}`)}
              </Button>
            ))}
          </div>
        )}
      </div>
      <div className="flex-1 bg-surface-muted p-4 sm:p-6">
        {item.channel === 'webhook' ? (
          <pre className="overflow-x-auto rounded-xl bg-surface p-4 font-mono text-[13px] leading-relaxed">{prettyJson(item.body)}</pre>
        ) : item.channel === 'sms' ? (
          <div className="max-w-sm rounded-2xl rounded-bl-sm bg-surface px-4 py-3 text-[15px] leading-relaxed shadow-[var(--shadow-card)] whitespace-pre-wrap [overflow-wrap:anywhere]">{item.body}</div>
        ) : view === 'html' && item.html ? (
          // sandbox="" = no scripts, no forms, no same-origin access: the email is inert.
          <iframe title={t('emailFrame', { subject: item.subject ?? '' })} sandbox="" srcDoc={item.html} className="h-[70dvh] w-full rounded-xl border border-line bg-white" />
        ) : (
          <pre className="whitespace-pre-wrap rounded-xl bg-surface p-4 font-sans text-[15px] leading-relaxed">{item.body}</pre>
        )}
      </div>
    </div>
  );
}

/** Saves a simulated attachment (e.g. the .ics invite) so it can be opened in a calendar app. */
function download(f: { filename: string; content_type: string; content: string }) {
  const url = URL.createObjectURL(new Blob([f.content], { type: f.content_type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: f.filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Webhook bodies are JSON: indent them for reading; anything else is shown as received. */
function prettyJson(body: string | null) {
  if (!body) return '';
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}
