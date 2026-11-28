'use client';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Copy, ExternalLink, Plus, Trash2 } from 'lucide-react';
import { BOOKING_URL } from '@/lib/api';
import { contrastRatio, ensureContrastOnWhite, isHexColor } from '@/lib/color';
import type { WidgetSettings as Widget } from '@/lib/types';
import { Alert, Badge, Button, Card, CardBody, CardHeader, ErrorState, Input, Skeleton, useToast } from '@/components/ui';
import { useAdminMutation, useAdminQuery, useRestaurant } from '../hooks';

export function buildSnippet(slug: string, pk: string) {
  return `<div id="tanco-reserve"></div>\n<script src="${BOOKING_URL}/widget/v1.js" data-tenant="${slug}" data-pk="${pk}" data-target="#tanco-reserve" async></script>`;
}

export function WidgetSettings({ onSaved, compact }: { onSaved?: () => void; compact?: boolean }) {
  const q = useAdminQuery<Widget>(['widget'], '/v1/admin/widget');
  const restaurant = useRestaurant();
  if (q.isPending || restaurant.isPending) return <Skeleton className="h-96" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (restaurant.isError) return <ErrorState error={restaurant.error} onRetry={() => restaurant.refetch()} />;
  return <WidgetEditor widget={q.data} slug={restaurant.data.slug} onSaved={onSaved} compact={compact} />;
}

function WidgetEditor({ widget, slug, onSaved, compact }: { widget: Widget; slug: string; onSaved?: () => void; compact?: boolean }) {
  const t = useTranslations('dashboard.settings.widget');
  const toast = useToast();
  const [origins, setOrigins] = useState<string[]>(widget.allowedOrigins ?? []);
  const [originInput, setOriginInput] = useState('');
  const [originError, setOriginError] = useState<string | null>(null);
  const [accent, setAccent] = useState(widget.accentColor ?? '#a3402a');
  const [logoUrl, setLogoUrl] = useState(widget.logoUrl ?? '');
  const [copied, setCopied] = useState(false);
  const [previewAccent, setPreviewAccent] = useState(widget.accentColor ?? '#a3402a');
  const save = useAdminMutation<{ allowedOrigins: string[]; accentColor: string; logoUrl: string | null }>((body) => ({ path: '/v1/admin/widget', method: 'PUT', body }));

  const validHex = isHexColor(accent);
  const ratio = validHex ? contrastRatio(accent, '#ffffff') : 1;
  const passes = ratio >= 4.5;
  useEffect(() => {
    if (!validHex) return;
    const id = setTimeout(() => setPreviewAccent(accent), 600);
    return () => clearTimeout(id);
  }, [accent, validHex]);
  const adjusted = validHex && !passes ? ensureContrastOnWhite(accent) : null;
  const snippet = widget.snippet || buildSnippet(slug, widget.publicKey);
  const previewSrc = `/${slug}?embed=1&pk=${encodeURIComponent(widget.publicKey)}&preview_accent=${encodeURIComponent(previewAccent)}`;

  const addOrigin = () => {
    const raw = originInput.trim().replace(/\/$/, '');
    try {
      const u = new URL(raw);
      if (u.protocol !== 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') throw new Error('https');
      if (!origins.includes(u.origin)) setOrigins([...origins, u.origin]);
      setOriginInput('');
      setOriginError(null);
    } catch (e) {
      setOriginError((e as Error).message === 'https' ? t('errors.https') : t('errors.origin'));
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      toast.show(t('copied'));
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.show(t('copyFailed'), 'error');
    }
  };

  const submit = async () => {
    if (!validHex) return;
    try {
      await save.mutateAsync({ allowedOrigins: origins, accentColor: accent.toLowerCase(), logoUrl: logoUrl.trim() || null });
      toast.show(t('saved'));
      onSaved?.();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : t('failed'), 'error');
    }
  };

  return (
    <div className={compact ? 'flex flex-col gap-6' : 'grid gap-6 xl:grid-cols-[minmax(0,1fr)_440px]'}>
      <div className="flex flex-col gap-6">
        <Card>
          <CardHeader title={t('snippetTitle')} description={t('snippetBody')} action={<Badge tone="neutral">{widget.publicKey}</Badge>} />
          <CardBody className="flex flex-col gap-3">
            <pre className="overflow-x-auto rounded-xl bg-[#1f1a17] p-4 text-[13px] leading-relaxed text-[#f4efe8]">
              <code>{snippet}</code>
            </pre>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={copy}>
                {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                {copied ? t('copiedShort') : t('copy')}
              </Button>
              <a href="/widget/demo.html" target="_blank" rel="noopener" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-sm font-medium text-ink-muted hover:bg-surface-muted hover:text-ink">
                {t('demoPage')}
                <ExternalLink size={14} aria-hidden="true" />
              </a>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title={t('brandTitle')} description={t('brandBody')} />
          <CardBody className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                {t('picker')}
                <input type="color" value={validHex ? accent : '#a3402a'} onChange={(e) => setAccent(e.target.value)} className="h-11 w-16 cursor-pointer rounded-xl border border-line-strong bg-surface p-1" />
              </label>
              <Input label={t('hex')} value={accent} onChange={(e) => setAccent(e.target.value)} maxLength={7} wrapperClassName="w-36" className="font-mono" error={validHex ? undefined : t('errors.hex')} />
              <div className="flex min-h-11 items-center gap-2">
                <span className="inline-flex min-h-11 items-center rounded-xl px-4 font-semibold text-white" style={{ background: validHex ? accent : '#999' }}>
                  {t('sample')}
                </span>
              </div>
            </div>
            {validHex && (
              <Alert tone={passes ? 'success' : 'warning'} title={t('contrast', { ratio: ratio.toFixed(2) })}>
                {passes ? t('contrastPass') : t('contrastFail', { adjusted: adjusted! })}
                {adjusted && (
                  <Button variant="secondary" size="sm" className="mt-2 min-h-10" onClick={() => setAccent(adjusted)}>
                    <span aria-hidden="true" className="h-4 w-4 rounded" style={{ background: adjusted }} />
                    {t('useAdjusted')}
                  </Button>
                )}
              </Alert>
            )}
            <Input label={t('logo')} type="url" optional={t('optional')} value={logoUrl} onChange={(e) => setLogoUrl(e.target.value)} placeholder="https://…" />
          </CardBody>
        </Card>

        <Card>
          <CardHeader title={t('originsTitle')} description={t('originsBody')} />
          <CardBody className="flex flex-col gap-3">
            {origins.length === 0 ? (
              <p className="text-sm text-ink-muted">{t('noOrigins')}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {origins.map((o) => (
                  <li key={o} className="flex min-h-11 items-center gap-2">
                    <code className="flex-1 truncate text-sm">{o}</code>
                    <Button variant="ghost" size="sm" className="h-10 w-10 px-0 text-danger" aria-label={t('removeOrigin', { origin: o })} onClick={() => setOrigins(origins.filter((x) => x !== o))}>
                      <Trash2 size={15} aria-hidden="true" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-end gap-2">
              <Input
                label={t('addOrigin')}
                value={originInput}
                placeholder="https://www.example.com"
                onChange={(e) => setOriginInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addOrigin();
                  }
                }}
                error={originError ?? undefined}
                wrapperClassName="flex-1"
              />
              <Button variant="secondary" onClick={addOrigin} className="mb-[1px]">
                <Plus size={16} aria-hidden="true" />
                {t('add')}
              </Button>
            </div>
          </CardBody>
        </Card>

        <div>
          <Button size="lg" onClick={submit} loading={save.isPending} disabled={!validHex}>
            {t('save')}
          </Button>
        </div>
      </div>

      {!compact && (
        <Card className="self-start xl:sticky xl:top-24">
          <CardHeader title={t('previewTitle')} description={t('previewBody')} />
          <div className="bg-[repeating-linear-gradient(45deg,#f4efe8_0,#f4efe8_10px,#faf7f2_10px,#faf7f2_20px)] p-4">
            <iframe key={previewSrc} src={previewSrc} title={t('previewFrame')} className="h-[640px] w-full rounded-xl border border-line bg-white" />
          </div>
        </Card>
      )}
    </div>
  );
}
