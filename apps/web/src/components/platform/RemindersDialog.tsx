'use client';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { unknownPlaceholders, type ReminderKind } from '@tanco/shared';
import { apiFetch, isApiError } from '@/lib/api';
import { Alert, Badge, Button, Checkbox, Dialog, Input, Skeleton, Textarea, useToast } from '@/components/ui';
import { useDT } from '@/components/dashboard/universal/i18n';

interface Group {
  kind: ReminderKind;
  count: number;
  businesses: { id: string; name: string }[];
  remindedRecently: number;
  placeholders: string[];
  template: { subject: string; body: string };
  example: { business: string; subject: string; body: string; cta: string; values: Record<string, string> };
}
interface Preview {
  groups: Group[];
  skipped: { id: string; name: string | null; reason: string }[];
}
interface Result {
  sent: { id: string; name: string; kind: string; recipients: number }[];
  skipped: { id: string; name: string | null; reason: string }[];
}

const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? values[k]! : m));

/**
 * Payment reminders for the selected businesses: one editable message per reminder type (the right type is picked
 * from each business's plan), with a live preview for one business. Tanco adds the greeting, the button to Plan &
 * billing and the footer; staff text is plain text.
 */
export function RemindersDialog({ ids, onClose, onSent }: { ids: string[]; onClose: () => void; onSent?: () => void }) {
  const t = useDT('platform.rem');
  const td = useDT('platform.detail');
  const toast = useToast();
  const qc = useQueryClient();
  const [force, setForce] = useState(false);
  const [drafts, setDrafts] = useState<Partial<Record<ReminderKind, { subject: string; body: string }>>>({});
  const [result, setResult] = useState<Result | null>(null);
  const preview = useQuery({
    queryKey: ['platform', 'reminders', 'preview', ids],
    queryFn: () => apiFetch<Preview>('/v1/platform/billing/reminders/preview', { method: 'POST', body: { tenantIds: ids } }),
    staleTime: 0,
  });
  useEffect(() => {
    if (!preview.data) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- start from the standard messages once loaded
    setDrafts(Object.fromEntries(preview.data.groups.map((g) => [g.kind, { ...g.template }])));
  }, [preview.data]);

  const groups = preview.data?.groups ?? [];
  const problems = groups.map((g) => {
    const d = drafts[g.kind];
    if (!d) return null;
    if (!d.subject.trim() || !d.body.trim()) return t('message');
    const bad = unknownPlaceholders(g.kind, `${d.subject} ${d.body}`);
    return bad.length ? t('unknown', { name: `{${bad[0]}}`, allowed: g.placeholders.map((p) => `{${p}}`).join(', ') }) : null;
  });
  const edited = (g: Group) => {
    const d = drafts[g.kind];
    return !!d && (d.subject !== g.template.subject || d.body !== g.template.body);
  };

  const send = useMutation({
    mutationFn: () =>
      apiFetch<Result>('/v1/platform/billing/reminders', {
        method: 'POST',
        body: {
          tenantIds: ids,
          force,
          // Only the messages that were changed are sent; the rest use the standard text.
          templates: Object.fromEntries(groups.filter(edited).map((g) => [g.kind, drafts[g.kind]])),
        },
      }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ['platform'] });
      toast.show(t('result', { sent: r.sent.length, skipped: r.skipped.length }));
      onSent?.();
      if (r.skipped.length) setResult(r);
      else onClose();
    },
  });

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('title')}
      description={result ? undefined : t('body')}
      size="lg"
      footer={
        result || (preview.data && groups.length === 0) ? (
          <Button onClick={onClose}>{t('close')}</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>
              {t('back')}
            </Button>
            <Button loading={send.isPending} disabled={!preview.data || problems.some(Boolean)} onClick={() => send.mutate()}>
              {t('confirm')}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="flex flex-col gap-3">
          <p className="font-medium">{t('result', { sent: result.sent.length, skipped: result.skipped.length })}</p>
          <h3 className="text-sm font-semibold">{t('skippedTitle')}</h3>
          <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto text-sm">
            {result.skipped.map((s) => (
              <li key={s.id}>
                <span className="font-medium">{s.name ?? s.id}</span>: <span className="text-ink-muted">{s.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : preview.isPending ? (
        <Skeleton className="h-64" aria-label={t('loading')} />
      ) : preview.isError ? (
        <Alert tone="danger">{preview.error instanceof Error ? preview.error.message : td('failed')}</Alert>
      ) : groups.length === 0 ? (
        <Alert tone="info">{t('nothingToSend')}</Alert>
      ) : (
        <div className="flex flex-col gap-5">
          {groups.map((g, i) => {
            const d = drafts[g.kind] ?? g.template;
            return (
              <section key={g.kind} aria-labelledby={`rem-${g.kind}`} className="rounded-2xl border border-line p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 id={`rem-${g.kind}`} className="font-semibold">
                    {td(`kinds.${g.kind}`)} <span className="font-normal text-ink-muted">· {t('recipients', { count: g.count })}</span>
                  </h3>
                  {edited(g) && (
                    <span className="flex items-center gap-2">
                      <Badge tone="info">{t('edited')}</Badge>
                      <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setDrafts((x) => ({ ...x, [g.kind]: { ...g.template } }))}>
                        <RotateCcw size={14} aria-hidden="true" />
                        {t('reset')}
                      </Button>
                    </span>
                  )}
                </div>
                <p className="mt-1 text-sm text-ink-muted">
                  {g.businesses.map((b) => b.name).join(', ')}
                  {g.count > g.businesses.length ? ` +${g.count - g.businesses.length}` : ''}
                </p>
                {g.remindedRecently > 0 && <p className="mt-1 text-sm text-warning">{t('remindedRecently', { count: g.remindedRecently })}</p>}
                <div className="mt-3 flex flex-col gap-3">
                  <Input label={t('subject')} value={d.subject} maxLength={150} onChange={(e) => setDrafts((x) => ({ ...x, [g.kind]: { ...d, subject: e.target.value } }))} />
                  <Textarea
                    label={t('message')}
                    rows={5}
                    value={d.body}
                    maxLength={3000}
                    hint={t('placeholders', { list: g.placeholders.map((p) => `{${p}}`).join(', ') })}
                    error={problems[i] ?? undefined}
                    onChange={(e) => setDrafts((x) => ({ ...x, [g.kind]: { ...d, body: e.target.value } }))}
                  />
                </div>
                <div className="mt-3 rounded-xl bg-surface-muted p-3 text-sm">
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">{t('previewFor', { business: g.example.business })}</p>
                  <p className="mt-1 font-semibold">{fill(d.subject, g.example.values)}</p>
                  <p className="mt-1 whitespace-pre-wrap text-ink-muted">{fill(d.body, g.example.values)}</p>
                  <p className="mt-2 text-xs font-medium text-brand">{t('button', { cta: g.example.cta })}</p>
                </div>
              </section>
            );
          })}
          {preview.data!.skipped.length > 0 && <p className="text-sm text-ink-muted">{t('skippedPreview', { count: preview.data!.skipped.length })}</p>}
          <Checkbox label={t('force')} checked={force} onChange={(e) => setForce(e.target.checked)} />
          {send.isError && (
            <Alert tone="danger" live>
              {isApiError(send.error, 'VALIDATION_ERROR') ? (send.error.message ?? td('failed')) : send.error instanceof Error ? send.error.message : td('failed')}
            </Alert>
          )}
        </div>
      )}
    </Dialog>
  );
}
