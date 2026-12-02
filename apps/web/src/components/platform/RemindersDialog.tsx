'use client';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { Alert, Button, Checkbox, Dialog, useToast } from '@/components/ui';
import { useDT } from '@/components/dashboard/universal/i18n';

interface Result {
  sent: { id: string; name: string; kind: string; recipients: number }[];
  skipped: { id: string; name: string | null; reason: string }[];
}

/** Confirm and send payment reminders to the owners of the selected businesses; shows what was skipped and why. */
export function RemindersDialog({ ids, onClose, onSent }: { ids: string[]; onClose: () => void; onSent?: () => void }) {
  const t = useDT('platform.rem');
  const td = useDT('platform.detail');
  const toast = useToast();
  const qc = useQueryClient();
  const [force, setForce] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const send = useMutation({
    mutationFn: () => apiFetch<Result>('/v1/platform/billing/reminders', { method: 'POST', body: { tenantIds: ids, force } }),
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
      footer={
        result ? (
          <Button onClick={onClose}>{t('close')}</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>
              {t('close')}
            </Button>
            <Button loading={send.isPending} onClick={() => send.mutate()}>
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
      ) : (
        <div className="flex flex-col gap-3">
          <p className="font-medium">{t('count', { count: ids.length })}</p>
          <Checkbox label={t('force')} checked={force} onChange={(e) => setForce(e.target.checked)} />
          {send.isError && (
            <Alert tone="danger" live>
              {send.error instanceof Error ? send.error.message : td('failed')}
            </Alert>
          )}
        </div>
      )}
    </Dialog>
  );
}
