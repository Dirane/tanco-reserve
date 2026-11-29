'use client';
import { useState, type FormEvent } from 'react';
import { Check, Copy, KeyRound, Pencil, Plus, RefreshCw, RotateCcw, Send, Trash2, Webhook } from 'lucide-react';
import { EVENT_TYPES, createWebhookEndpointSchema } from '@tanco/shared';
import { isApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { WebhookDelivery, WebhookDeliveryStatus, WebhookEndpoint } from '@/lib/types-admin';
import { Alert, Badge, Button, Card, CardBody, CardHeader, Checkbox, Dialog, EmptyState, ErrorState, Input, Skeleton, cn, useToast, type Tone } from '@/components/ui';
import { asItems, useAdminMutation, useAdminQuery, type ListResponse } from '../hooks';
import { useTenant } from './hooks';
import { useDT } from './i18n';

/** Events customers can subscribe to (internal auth/invite events are never sent out). */
export const WEBHOOK_EVENTS = EVENT_TYPES.filter((e) => !e.startsWith('auth.') && !e.startsWith('member.'));

export const DELIVERY_TONE: Record<WebhookDeliveryStatus, Tone> = { PENDING: 'info', SUCCEEDED: 'success', FAILED: 'warning', DEAD: 'danger' };

/** Toggle an event in a selection; '*' (all events) is exclusive. */
export function toggleEvent(selected: readonly string[], event: string, on: boolean): string[] {
  if (event === '*') return on ? ['*'] : [];
  const base = selected.filter((e) => e !== '*' && e !== event);
  return on ? [...base, event] : base;
}

export const VERIFY_SAMPLE = `import crypto from 'node:crypto';

// Express: app.post('/tanco', express.raw({ type: 'application/json' }), handler)
export function verifyTanco(req, secret) {
  const timestamp = req.header('X-Tanco-Timestamp');
  const header = req.header('X-Tanco-Signature') ?? ''; // "v1=<hex>"
  const body = req.body.toString('utf8');               // raw body, unparsed
  const expected = crypto.createHmac('sha256', secret).update(\`\${timestamp}.\${body}\`).digest('hex');
  const given = header.replace(/^v1=/, '');
  const fresh = Math.abs(Date.now() / 1000 - Number(timestamp)) < 300; // 5 min replay window
  return fresh && given.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}`;

type EndpointDraft = { id?: string; url: string; description: string; events: string[]; active: boolean };

export function DevelopersSettings() {
  const t = useDT('dashboard.developers');
  const toast = useToast();
  const tenant = useTenant();
  const zone = tenant.data?.timeZone ?? 'UTC';
  const q = useAdminQuery<ListResponse<WebhookEndpoint>>(['webhooks'], '/v1/admin/webhook-endpoints');
  const endpoints = asItems(q.data);
  const [draft, setDraft] = useState<EndpointDraft | null>(null);
  const [secret, setSecret] = useState<{ url: string; secret: string } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'delete' | 'rotate'; endpoint: WebhookEndpoint } | null>(null);
  const selected = endpoints.find((e) => e.id === selectedId) ?? endpoints[0] ?? null;

  const remove = useAdminMutation<WebhookEndpoint>((e) => ({ path: `/v1/admin/webhook-endpoints/${e.id}`, method: 'DELETE' }), { invalidate: [['webhooks']] });
  const rotate = useAdminMutation<WebhookEndpoint, WebhookEndpoint & { secret?: string }>((e) => ({ path: `/v1/admin/webhook-endpoints/${e.id}/rotate-secret`, method: 'POST' }), { invalidate: [['webhooks']] });
  const test = useAdminMutation<WebhookEndpoint>((e) => ({ path: `/v1/admin/webhook-endpoints/${e.id}/test`, method: 'POST' }), { invalidate: [['webhooks'], ['deliveries']] });

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader
          title={t('endpointsTitle')}
          description={t('endpointsBody')}
          action={
            <Button size="sm" className="min-h-11" onClick={() => setDraft({ url: 'https://', description: '', events: ['*'], active: true })}>
              <Plus size={16} aria-hidden="true" />
              {t('add')}
            </Button>
          }
        />
        {q.isPending ? (
          <CardBody>
            <Skeleton className="h-24" />
          </CardBody>
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : endpoints.length === 0 ? (
          <EmptyState icon={Webhook} title={t('emptyTitle')} description={t('emptyBody')} />
        ) : (
          <ul className="divide-y divide-line">
            {endpoints.map((e) => (
              <li key={e.id} className={cn('flex flex-col gap-3 px-5 py-3 lg:flex-row lg:items-center', selected?.id === e.id && 'bg-brand-soft/30')}>
                <button type="button" onClick={() => setSelectedId(e.id)} aria-pressed={selected?.id === e.id} className="min-h-11 min-w-0 flex-1 text-left">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="break-all font-mono text-sm font-semibold">{e.url}</span>
                    <Badge tone={e.active ? 'success' : 'neutral'} dot>
                      {e.active ? t('active') : t('disabled')}
                    </Badge>
                  </span>
                  <span className="block text-sm text-ink-muted">
                    {e.description ? `${e.description} · ` : ''}
                    {e.events.includes('*') ? t('allEvents') : t('eventsCount', { count: e.events.length })}
                  </span>
                </button>
                <div className="flex flex-wrap gap-1">
                  <Button
                    variant="secondary"
                    size="sm"
                    className="min-h-11"
                    loading={test.isPending && test.variables?.id === e.id}
                    onClick={async () => {
                      try {
                        await test.mutateAsync(e);
                        setSelectedId(e.id);
                        toast.show(t('testSent'));
                      } catch (err) {
                        toast.show(err instanceof Error ? err.message : t('failed'), 'error');
                      }
                    }}
                  >
                    <Send size={15} aria-hidden="true" />
                    {t('test')}
                  </Button>
                  <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setDraft({ id: e.id, url: e.url, description: e.description ?? '', events: e.events, active: e.active })} aria-label={t('editUrl', { url: e.url })}>
                    <Pencil size={15} aria-hidden="true" />
                  </Button>
                  <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setConfirm({ kind: 'rotate', endpoint: e })} aria-label={t('rotateUrl', { url: e.url })}>
                    <KeyRound size={15} aria-hidden="true" />
                  </Button>
                  <Button variant="ghost" size="sm" className="min-h-11 text-danger" onClick={() => setConfirm({ kind: 'delete', endpoint: e })} aria-label={t('deleteUrl', { url: e.url })}>
                    <Trash2 size={15} aria-hidden="true" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {selected && <Deliveries endpoint={selected} zone={zone} />}

      <Card>
        <CardHeader title={t('verifyTitle')} description={t('verifyBody')} />
        <CardBody className="flex flex-col gap-3">
          <ul className="list-disc pl-5 text-sm text-ink-muted">
            <li>{t('verifyStep1')}</li>
            <li>{t('verifyStep2')}</li>
            <li>{t('verifyStep3')}</li>
          </ul>
          <CopyBox value={VERIFY_SAMPLE} label={t('copyCode')} multiline />
        </CardBody>
      </Card>

      <Dialog open={!!draft} onClose={() => setDraft(null)} title={draft?.id ? t('editTitle') : t('newTitle')} className="max-w-xl">
        {draft && (
          <EndpointForm
            key={draft.id ?? 'new'}
            draft={draft}
            onDone={(created) => {
              setDraft(null);
              if (created?.secret) setSecret({ url: created.url, secret: created.secret });
            }}
          />
        )}
      </Dialog>

      <Dialog open={!!secret} onClose={() => setSecret(null)} title={t('secretTitle')} description={secret?.url} footer={<Button onClick={() => setSecret(null)}>{t('secretDone')}</Button>}>
        {secret && (
          <div className="flex flex-col gap-3">
            <Alert tone="warning" title={t('secretWarnTitle')}>
              {t('secretWarnBody')}
            </Alert>
            <CopyBox value={secret.secret} label={t('copySecret')} />
          </div>
        )}
      </Dialog>

      <Dialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={confirm?.kind === 'delete' ? t('deleteTitle') : t('rotateTitle')}
        description={confirm?.endpoint.url}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant="danger"
              loading={remove.isPending || rotate.isPending}
              onClick={async () => {
                if (!confirm) return;
                try {
                  if (confirm.kind === 'delete') {
                    await remove.mutateAsync(confirm.endpoint);
                    toast.show(t('deleted'));
                  } else {
                    const res = await rotate.mutateAsync(confirm.endpoint);
                    if (res?.secret) setSecret({ url: confirm.endpoint.url, secret: res.secret });
                  }
                } catch (e) {
                  toast.show(e instanceof Error ? e.message : t('failed'), 'error');
                }
                setConfirm(null);
              }}
            >
              {confirm?.kind === 'delete' ? t('confirmDelete') : t('confirmRotate')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-muted">{confirm?.kind === 'delete' ? t('deleteBody') : t('rotateBody')}</p>
      </Dialog>
    </div>
  );
}

function EndpointForm({ draft, onDone }: { draft: EndpointDraft; onDone: (created?: WebhookEndpoint) => void }) {
  const t = useDT('dashboard.developers');
  const toast = useToast();
  const [v, setV] = useState(draft);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const save = useAdminMutation<Record<string, unknown>, WebhookEndpoint>(
    (body) => (v.id ? { path: `/v1/admin/webhook-endpoints/${v.id}`, method: 'PATCH', body } : { path: '/v1/admin/webhook-endpoints', method: 'POST', body }),
    { invalidate: [['webhooks']] },
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = { url: v.url.trim(), ...(v.description.trim() ? { description: v.description.trim() } : {}), events: v.events };
    const parsed = createWebhookEndpointSchema.safeParse(body);
    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const i of parsed.error.issues) errs[String(i.path[0])] ??= i.path[0] === 'url' ? t('urlInvalid') : i.path[0] === 'events' ? t('eventsRequired') : i.message;
      return setErrors(errs);
    }
    setErrors({});
    setFormError(null);
    try {
      const res = await save.mutateAsync(v.id ? { ...body, description: v.description.trim() || null, active: v.active } : body);
      toast.show(v.id ? t('saved') : t('created'));
      onDone(v.id ? undefined : res);
    } catch (err) {
      if (isApiError(err, 'VALIDATION_ERROR')) setErrors(err.fieldErrors());
      else setFormError(err instanceof Error ? err.message : t('failed'));
    }
  };

  const all = v.events.includes('*');
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      {formError && (
        <Alert tone="danger" live>
          {formError}
        </Alert>
      )}
      <Input label={t('url')} type="url" inputMode="url" value={v.url} onChange={(e) => setV({ ...v, url: e.target.value })} error={errors.url} hint={t('urlHint')} autoFocus />
      <Input label={t('description')} optional={t('optional')} maxLength={200} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
      <fieldset>
        <legend className="mb-1 text-sm font-medium">{t('events')}</legend>
        {errors.events && (
          <p role="alert" className="text-[13px] font-medium text-danger">
            {errors.events}
          </p>
        )}
        <Checkbox label={t('allEventsLabel')} checked={all} onChange={(e) => setV({ ...v, events: toggleEvent(v.events, '*', e.target.checked) })} />
        <div className="grid max-h-60 overflow-y-auto rounded-xl border border-line px-3 sm:grid-cols-2">
          {WEBHOOK_EVENTS.map((ev) => (
            <Checkbox key={ev} label={<span className="font-mono text-[13px]">{ev}</span>} checked={all || v.events.includes(ev)} disabled={all} onChange={(e) => setV({ ...v, events: toggleEvent(v.events, ev, e.target.checked) })} />
          ))}
        </div>
      </fieldset>
      {v.id && <Checkbox label={t('activeLabel')} checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} />}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => onDone()}>
          {t('cancel')}
        </Button>
        <Button type="submit" loading={save.isPending}>
          {v.id ? t('save') : t('create')}
        </Button>
      </div>
    </form>
  );
}

function Deliveries({ endpoint, zone }: { endpoint: WebhookEndpoint; zone: string }) {
  const t = useDT('dashboard.developers');
  const toast = useToast();
  const q = useAdminQuery<ListResponse<WebhookDelivery>>(['deliveries', endpoint.id], `/v1/admin/webhook-endpoints/${endpoint.id}/deliveries`, undefined, { refetchInterval: 10_000 });
  const replay = useAdminMutation<WebhookDelivery>((d) => ({ path: `/v1/admin/webhook-deliveries/${d.id}/replay`, method: 'POST' }), { invalidate: [['deliveries', endpoint.id]] });
  const items = asItems(q.data);
  return (
    <Card>
      <CardHeader
        title={t('deliveriesTitle')}
        description={<span className="break-all">{endpoint.url}</span>}
        action={
          <Button variant="ghost" size="sm" className="min-h-11" onClick={() => q.refetch()} loading={q.isFetching}>
            {!q.isFetching && <RefreshCw size={15} aria-hidden="true" />}
            {t('refresh')}
          </Button>
        }
      />
      {q.isPending ? (
        <CardBody>
          <Skeleton className="h-32" />
        </CardBody>
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title={t('noDeliveries')} description={t('noDeliveriesBody')} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <caption className="sr-only">{t('deliveriesTitle')}</caption>
            <thead className="border-b border-line bg-surface-muted text-xs uppercase tracking-wide text-ink-subtle">
              <tr>
                {(['colEvent', 'colStatus', 'colAttempts', 'colCode', 'colWhen', 'colNext', 'colActions'] as const).map((k) => (
                  <th key={k} scope="col" className="px-4 py-2.5 font-semibold">
                    {k === 'colActions' ? <span className="sr-only">{t(k)}</span> : t(k)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((d) => (
                <tr key={d.id} className="border-b border-line last:border-b-0">
                  <td className="px-4 py-2 font-mono text-[13px]">{d.eventType}</td>
                  <td className="px-4 py-2">
                    <Badge tone={DELIVERY_TONE[d.status] ?? 'neutral'} dot>
                      {t(`statuses.${d.status}`)}
                    </Badge>
                    {d.lastError && <span className="mt-0.5 block max-w-[220px] truncate text-xs text-ink-muted" title={d.lastError}>{d.lastError}</span>}
                  </td>
                  <td className="tabular px-4 py-2">{d.attempts}</td>
                  <td className="tabular px-4 py-2">{d.lastStatusCode ?? '—'}</td>
                  <td className="px-4 py-2 text-ink-muted">{formatDateTime(d.deliveredAt ?? d.createdAt, zone)}</td>
                  <td className="px-4 py-2 text-ink-muted">{d.nextAttemptAt && d.status !== 'SUCCEEDED' ? formatDateTime(d.nextAttemptAt, zone) : '—'}</td>
                  <td className="px-4 py-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="min-h-11"
                      loading={replay.isPending && replay.variables?.id === d.id}
                      onClick={async () => {
                        try {
                          await replay.mutateAsync(d);
                          toast.show(t('replayed'));
                        } catch (e) {
                          toast.show(e instanceof Error ? e.message : t('failed'), 'error');
                        }
                      }}
                    >
                      <RotateCcw size={14} aria-hidden="true" />
                      {t('replay')}
                      <span className="sr-only"> {d.eventType}</span>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function CopyBox({ value, label, multiline }: { value: string; label: string; multiline?: boolean }) {
  const t = useDT('dashboard.developers');
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative rounded-xl border border-line bg-ink/[0.03]">
      <pre className={cn('overflow-x-auto p-3 pr-28 font-mono text-[13px] leading-5', multiline ? 'whitespace-pre' : 'whitespace-pre-wrap break-all')} data-testid="copy-box">
        {value}
      </pre>
      <Button
        variant="secondary"
        size="sm"
        className="absolute right-2 top-2 min-h-11"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            toast.show(t('copied'));
            setTimeout(() => setCopied(false), 2000);
          } catch {
            toast.show(t('copyFailed'), 'error');
          }
        }}
      >
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        {label}
      </Button>
    </div>
  );
}
