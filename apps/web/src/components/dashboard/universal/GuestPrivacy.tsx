'use client';
import { useState } from 'react';
import { Download, ShieldX } from 'lucide-react';
import { downloadAuthed } from '@/lib/api';
import { isOwner, useAuth } from '@/lib/auth';
import type { Guest } from '@/lib/types';
import { Alert, Button, Dialog, Input, useToast } from '@/components/ui';
import { useAdminMutation } from '../hooks';
import { useDT } from './i18n';

export const ERASE_WORD = 'ERASE';

/** Typed confirmation: the word, case-insensitive, surrounding spaces ignored. */
export function eraseConfirmed(input: string): boolean {
  return input.trim().toUpperCase() === ERASE_WORD;
}

export function safeFilename(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'customer';
}

/** GDPR export (any staff) and erase (OWNER only) for one customer. */
export function GuestPrivacyActions({ guest, onErased }: { guest: Guest; onErased: () => void }) {
  const t = useDT('dashboard.privacy');
  const toast = useToast();
  const { role } = useAuth();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const erase = useAdminMutation<void>(() => ({ path: `/v1/admin/guests/${guest.id}/erase`, method: 'POST' }), { invalidate: [['guests'], ['bookings']] });

  return (
    <section aria-labelledby="privacy-title" className="mt-6 flex flex-col gap-3 border-t border-line pt-5">
      <h3 id="privacy-title" className="text-sm font-semibold">
        {t('title')}
      </h3>
      <p className="text-sm text-ink-muted">{t('body')}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await downloadAuthed(`/v1/admin/guests/${guest.id}/export`, {}, `${safeFilename(guest.name)}-export.json`);
              toast.show(t('exported'));
            } catch {
              toast.show(t('exportFailed'), 'error');
            } finally {
              setBusy(false);
            }
          }}
        >
          {!busy && <Download size={16} aria-hidden="true" />}
          {t('export')}
        </Button>
        {isOwner(role) && (
          <Button variant="ghost" className="text-danger" onClick={() => setOpen(true)}>
            <ShieldX size={16} aria-hidden="true" />
            {t('erase')}
          </Button>
        )}
      </div>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={t('eraseTitle', { name: guest.name })}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t('cancel')}
            </Button>
            <Button
              variant="danger"
              disabled={!eraseConfirmed(typed)}
              loading={erase.isPending}
              onClick={async () => {
                setError(null);
                try {
                  await erase.mutateAsync();
                  toast.show(t('erased'));
                  setOpen(false);
                  onErased();
                } catch (e) {
                  setError(e instanceof Error ? e.message : t('failed'));
                }
              }}
            >
              {t('confirmErase')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Alert tone="danger" title={t('eraseWarnTitle')}>
            {t('eraseWarnBody')}
          </Alert>
          {error && (
            <Alert tone="danger" live>
              {error}
            </Alert>
          )}
          <Input label={t('typeToConfirm', { word: ERASE_WORD })} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </div>
      </Dialog>
    </section>
  );
}
