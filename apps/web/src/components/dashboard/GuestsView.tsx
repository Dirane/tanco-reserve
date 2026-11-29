'use client';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Search, UserRound, X } from 'lucide-react';
import { formatDate } from '@/lib/format';
import type { Guest } from '@/lib/types';
import { Badge, Button, Drawer, EmptyState, ErrorState, Skeleton, Textarea, useToast } from '@/components/ui';
import { useAdminMutation, useAdminQuery, useRestaurant } from './hooks';
import { PageHeader } from './PageHeader';
import { useIndustry } from './universal/hooks';
import { useDT } from './universal/i18n';
import { GuestPrivacyActions } from './universal/GuestPrivacy';

export function GuestsView() {
  const t = useTranslations('dashboard.guests');
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const restaurant = useRestaurant();
  const zone = restaurant.data?.timeZone ?? 'UTC';
  const { isRestaurant } = useIndustry();
  const tc = useDT('dashboard.customers');

  useEffect(() => {
    const id = setTimeout(() => setSearch(input.trim()), 250);
    return () => clearTimeout(id);
  }, [input]);

  const guests = useAdminQuery<{ items: Guest[] }>(['guests'], '/v1/admin/guests', { search: search || undefined }, { placeholderData: (prev) => prev });
  const items = guests.data?.items ?? [];
  const open = items.find((g) => g.id === openId) ?? null;

  return (
    <>
      <PageHeader title={isRestaurant ? t('title') : tc('title')} description={isRestaurant ? t('subtitle') : tc('subtitle')} />
      <label className="relative mb-5 block max-w-md">
        <span className="sr-only">{t('searchLabel')}</span>
        <Search size={16} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-subtle" />
        <input
          type="search"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={t('searchPlaceholder')}
          className="min-h-11 w-full rounded-xl border border-line-strong bg-surface pl-9 pr-3 text-[15px]"
        />
      </label>

      {guests.isPending ? (
        <Skeleton className="h-80" />
      ) : guests.isError ? (
        <ErrorState error={guests.error} onRetry={() => guests.refetch()} />
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong bg-surface">
          <EmptyState icon={UserRound} title={search ? t('noMatchTitle') : t('emptyTitle')} description={search ? t('noMatchBody', { search }) : t('emptyBody')} />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
          <table className="w-full min-w-[720px] text-left text-sm">
            <caption className="sr-only">{t('title')}</caption>
            <thead className="border-b border-line bg-surface-muted text-xs uppercase tracking-wide text-ink-subtle">
              <tr>
                <th scope="col" className="px-4 py-3 font-semibold">{t('colName')}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{t('colContact')}</th>
                <th scope="col" className="px-4 py-3 text-right font-semibold">{t('colVisits')}</th>
                <th scope="col" className="px-4 py-3 text-right font-semibold">{t('colNoShows')}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{t('colLast')}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{t('colTags')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((g) => (
                <tr key={g.id} className="border-b border-line last:border-b-0 hover:bg-canvas">
                  <td className="px-4 py-2">
                    <button type="button" onClick={() => setOpenId(g.id)} className="min-h-11 text-left font-semibold text-ink underline-offset-2 hover:text-brand hover:underline">
                      {g.name}
                    </button>
                  </td>
                  <td className="px-4 py-2 text-ink-muted">
                    <span className="block">{g.email ?? '—'}</span>
                    {g.phone && <span className="block text-xs">{g.phone}</span>}
                  </td>
                  <td className="tabular px-4 py-2 text-right">{g.visitCount}</td>
                  <td className={`tabular px-4 py-2 text-right ${g.noShowCount > 0 ? 'font-semibold text-danger' : ''}`}>{g.noShowCount}</td>
                  <td className="px-4 py-2 text-ink-muted">{g.lastVisitAt ? formatDate(g.lastVisitAt, zone) : '—'}</td>
                  <td className="px-4 py-2">
                    <div className="flex flex-wrap gap-1">
                      {g.tags.map((tag) => (
                        <Badge key={tag} tone="info">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Drawer open={!!open} onClose={() => setOpenId(null)} title={open?.name ?? ''} description={open?.email ?? open?.phone ?? undefined}>
        {open && <GuestEditor key={open.id} guest={open} onSaved={() => setOpenId(null)} />}
        {open && <GuestPrivacyActions guest={open} onErased={() => setOpenId(null)} />}
      </Drawer>
    </>
  );
}

function GuestEditor({ guest, onSaved }: { guest: Guest; onSaved: () => void }) {
  const t = useTranslations('dashboard.guests');
  const toast = useToast();
  const [notes, setNotes] = useState(guest.notes ?? '');
  const [tags, setTags] = useState<string[]>(guest.tags);
  const [tagInput, setTagInput] = useState('');
  const save = useAdminMutation<{ notes: string; tags: string[] }>((body) => ({ path: `/v1/admin/guests/${guest.id}`, method: 'PATCH', body }), { invalidate: [['guests']] });

  const addTag = () => {
    const v = tagInput.trim().slice(0, 30);
    if (v && !tags.includes(v) && tags.length < 20) setTags([...tags, v]);
    setTagInput('');
  };

  return (
    <div className="flex flex-col gap-5">
      <dl className="grid grid-cols-3 gap-3 text-center">
        <div className="rounded-xl bg-surface-muted p-3">
          <dt className="text-xs text-ink-subtle">{t('colVisits')}</dt>
          <dd className="tabular text-xl font-semibold">{guest.visitCount}</dd>
        </div>
        <div className="rounded-xl bg-surface-muted p-3">
          <dt className="text-xs text-ink-subtle">{t('colNoShows')}</dt>
          <dd className="tabular text-xl font-semibold">{guest.noShowCount}</dd>
        </div>
        <div className="rounded-xl bg-surface-muted p-3">
          <dt className="text-xs text-ink-subtle">{t('colContact')}</dt>
          <dd className="truncate text-sm font-medium">{guest.phone ?? '—'}</dd>
        </div>
      </dl>
      <Textarea label={t('notes')} hint={t('notesHint')} rows={5} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
      <div className="flex flex-col gap-2">
        <label htmlFor="tag-input" className="text-sm font-medium">
          {t('tags')}
        </label>
        <div className="flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <span key={tag} className="inline-flex items-center gap-1 rounded-full bg-info-soft py-0.5 pl-2.5 pr-1 text-xs font-semibold text-info">
              {tag}
              <button type="button" onClick={() => setTags(tags.filter((x) => x !== tag))} className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-info/10" aria-label={t('removeTag', { tag })}>
                <X size={12} aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            id="tag-input"
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ',') {
                e.preventDefault();
                addTag();
              }
            }}
            placeholder={t('tagPlaceholder')}
            className="min-h-11 flex-1 rounded-xl border border-line-strong bg-surface px-3 text-[15px]"
          />
          <Button variant="secondary" onClick={addTag}>
            {t('addTag')}
          </Button>
        </div>
      </div>
      <Button
        loading={save.isPending}
        onClick={async () => {
          try {
            await save.mutateAsync({ notes, tags });
            toast.show(t('saved'));
            onSaved();
          } catch (e) {
            toast.show(e instanceof Error ? e.message : t('saveFailed'), 'error');
          }
        }}
      >
        {t('save')}
      </Button>
    </div>
  );
}
