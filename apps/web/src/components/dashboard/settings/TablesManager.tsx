'use client';
import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { LayoutGrid, Pencil, Plus, Trash2 } from 'lucide-react';
import { canManage, useAuth } from '@/lib/auth';
import type { Area, DiningTable } from '@/lib/types';
import { Alert, Badge, Button, Card, CardBody, CardHeader, Checkbox, Dialog, EmptyState, ErrorState, Input, Select, Skeleton, useToast } from '@/components/ui';
import { asItems, useAdminMutation, useAdminQuery, type ListResponse } from '../hooks';

type TableDraft = { id?: string; areaId: string; name: string; minSeats: number; maxSeats: number; onlineBookable: boolean };

export function TablesManager() {
  const t = useTranslations('dashboard.settings.tables');
  const toast = useToast();
  const { role } = useAuth();
  const editable = canManage(role);
  const areasQ = useAdminQuery<ListResponse<Area>>(['areas'], '/v1/admin/areas');
  const tablesQ = useAdminQuery<ListResponse<DiningTable>>(['tables'], '/v1/admin/tables');
  const areas = asItems(areasQ.data);
  const tables = asItems(tablesQ.data);
  const [newArea, setNewArea] = useState('');
  const [editArea, setEditArea] = useState<Area | null>(null);
  const [deleteArea, setDeleteArea] = useState<Area | null>(null);
  const [draft, setDraft] = useState<TableDraft | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(false);

  const onError = (e: unknown) => toast.show(e instanceof Error ? e.message : t('failed'), 'error');
  const addArea = useAdminMutation<{ name: string }>((body) => ({ path: '/v1/admin/areas', method: 'POST', body: { ...body, sortOrder: areas.length } }));
  const renameArea = useAdminMutation<Area>((a) => ({ path: `/v1/admin/areas/${a.id}`, method: 'PATCH', body: { name: a.name } }));
  const removeArea = useAdminMutation<Area>((a) => ({ path: `/v1/admin/areas/${a.id}`, method: 'DELETE' }));
  const saveTable = useAdminMutation<TableDraft>(({ id, ...body }) => (id ? { path: `/v1/admin/tables/${id}`, method: 'PATCH', body } : { path: '/v1/admin/tables', method: 'POST', body }));
  const deactivate = useAdminMutation<DiningTable>((tb) => ({ path: `/v1/admin/tables/${tb.id}`, method: 'DELETE' }));

  if (areasQ.isPending || tablesQ.isPending) return <Skeleton className="h-96" />;
  if (areasQ.isError) return <ErrorState error={areasQ.error} onRetry={() => areasQ.refetch()} />;
  if (tablesQ.isError) return <ErrorState error={tablesQ.error} onRetry={() => tablesQ.refetch()} />;

  const visible = tables.filter((x) => showInactive || x.active !== false);
  const seats = tables.filter((x) => x.active !== false).reduce((n, x) => n + x.maxSeats, 0);

  const submitDraft = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    if (!draft.name.trim() || !draft.areaId) return setDraftError(t('errors.required'));
    if (draft.minSeats > draft.maxSeats) return setDraftError(t('errors.seats'));
    setDraftError(null);
    try {
      await saveTable.mutateAsync({ ...draft, name: draft.name.trim() });
      toast.show(draft.id ? t('tableSaved') : t('tableAdded'));
      setDraft(null);
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : t('failed'));
    }
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[320px_minmax(0,1fr)]">
      <Card className="self-start">
        <CardHeader title={t('areasTitle')} description={t('areasBody')} />
        <CardBody className="flex flex-col gap-3">
          {areas.length === 0 && <p className="text-sm text-ink-muted">{t('noAreas')}</p>}
          <ul className="flex flex-col divide-y divide-line">
            {areas.map((a) => (
              <li key={a.id} className="flex min-h-12 items-center gap-2">
                <span className="flex-1 font-medium">{a.name}</span>
                <span className="text-xs text-ink-subtle">{t('tableCount', { count: tables.filter((x) => x.areaId === a.id && x.active !== false).length })}</span>
                {editable && (
                  <>
                    <Button variant="ghost" size="sm" className="h-10 w-10 px-0" aria-label={t('renameArea', { name: a.name })} onClick={() => setEditArea({ ...a })}>
                      <Pencil size={15} aria-hidden="true" />
                    </Button>
                    <Button variant="ghost" size="sm" className="h-10 w-10 px-0 text-danger" aria-label={t('deleteArea', { name: a.name })} onClick={() => setDeleteArea(a)}>
                      <Trash2 size={15} aria-hidden="true" />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
          {editable && (
            <form
              className="flex items-end gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newArea.trim()) return;
                try {
                  await addArea.mutateAsync({ name: newArea.trim() });
                  setNewArea('');
                  toast.show(t('areaAdded'));
                } catch (err) {
                  onError(err);
                }
              }}
            >
              <Input label={t('newArea')} value={newArea} onChange={(e) => setNewArea(e.target.value)} wrapperClassName="flex-1" maxLength={60} />
              <Button type="submit" variant="secondary" loading={addArea.isPending}>
                {t('add')}
              </Button>
            </form>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title={t('tablesTitle')}
          description={t('tablesBody', { tables: tables.filter((x) => x.active !== false).length, seats })}
          action={
            editable && areas.length > 0 ? (
              <Button size="sm" className="min-h-10" onClick={() => setDraft({ areaId: areas[0]!.id, name: `T${tables.length + 1}`, minSeats: 1, maxSeats: 4, onlineBookable: true })}>
                <Plus size={16} aria-hidden="true" />
                {t('addTable')}
              </Button>
            ) : undefined
          }
        />
        {tables.length === 0 ? (
          <EmptyState icon={LayoutGrid} title={t('emptyTitle')} description={areas.length ? t('emptyBody') : t('emptyNoAreas')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <caption className="sr-only">{t('tablesTitle')}</caption>
              <thead className="border-b border-line bg-surface-muted text-xs uppercase tracking-wide text-ink-subtle">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-semibold">{t('colName')}</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">{t('colArea')}</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">{t('colSeats')}</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">{t('colOnline')}</th>
                  {editable && <th scope="col" className="px-4 py-2.5 text-right font-semibold"><span className="sr-only">{t('colActions')}</span></th>}
                </tr>
              </thead>
              <tbody>
                {visible.map((tb) => (
                  <tr key={tb.id} className={`border-b border-line last:border-b-0 ${tb.active === false ? 'text-ink-subtle' : ''}`}>
                    <td className="px-4 py-2 font-semibold">{tb.name}</td>
                    <td className="px-4 py-2">{tb.areaName ?? areas.find((a) => a.id === tb.areaId)?.name}</td>
                    <td className="tabular px-4 py-2">
                      {tb.minSeats}–{tb.maxSeats}
                    </td>
                    <td className="px-4 py-2">
                      {tb.active === false ? <Badge>{t('inactive')}</Badge> : tb.onlineBookable ? <Badge tone="success">{t('online')}</Badge> : <Badge tone="warning">{t('staffOnly')}</Badge>}
                    </td>
                    {editable && (
                      <td className="px-4 py-1.5 text-right">
                        {tb.active === false ? null : (
                          <>
                            <Button variant="ghost" size="sm" className="h-10 w-10 px-0" aria-label={t('editTable', { name: tb.name })} onClick={() => setDraft({ id: tb.id, areaId: tb.areaId, name: tb.name, minSeats: tb.minSeats, maxSeats: tb.maxSeats, onlineBookable: tb.onlineBookable })}>
                              <Pencil size={15} aria-hidden="true" />
                            </Button>
                            <Button variant="ghost" size="sm" className="h-10 w-10 px-0 text-danger" aria-label={t('deactivate', { name: tb.name })} onClick={() => deactivate.mutateAsync(tb).then(() => toast.show(t('deactivated', { name: tb.name }))).catch(onError)}>
                              <Trash2 size={15} aria-hidden="true" />
                            </Button>
                          </>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {tables.some((x) => x.active === false) && (
              <div className="border-t border-line px-4 py-2">
                <Checkbox label={t('showInactive')} checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
              </div>
            )}
          </div>
        )}
      </Card>

      <Dialog
        open={!!draft}
        onClose={() => setDraft(null)}
        title={draft?.id ? t('editTableTitle') : t('addTableTitle')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDraft(null)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="table-form" loading={saveTable.isPending}>
              {t('save')}
            </Button>
          </>
        }
      >
        {draft && (
          <form id="table-form" noValidate onSubmit={submitDraft} className="grid grid-cols-2 gap-4">
            {draftError && (
              <Alert tone="danger" live className="col-span-2">
                {draftError}
              </Alert>
            )}
            <Input label={t('colName')} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={30} />
            <Select label={t('colArea')} value={draft.areaId} onChange={(e) => setDraft({ ...draft, areaId: e.target.value })}>
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
            <Input label={t('minSeats')} type="number" min={1} max={50} value={draft.minSeats} onChange={(e) => setDraft({ ...draft, minSeats: Number(e.target.value) || 1 })} />
            <Input label={t('maxSeats')} type="number" min={1} max={50} value={draft.maxSeats} onChange={(e) => setDraft({ ...draft, maxSeats: Number(e.target.value) || 1 })} />
            <Checkbox className="col-span-2" label={t('onlineBookable')} hint={t('onlineBookableHint')} checked={draft.onlineBookable} onChange={(e) => setDraft({ ...draft, onlineBookable: e.target.checked })} />
          </form>
        )}
      </Dialog>

      <Dialog
        open={!!editArea}
        onClose={() => setEditArea(null)}
        title={t('renameAreaTitle')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditArea(null)}>
              {t('cancel')}
            </Button>
            <Button
              loading={renameArea.isPending}
              onClick={async () => {
                if (!editArea?.name.trim()) return;
                try {
                  await renameArea.mutateAsync(editArea);
                  setEditArea(null);
                } catch (err) {
                  onError(err);
                }
              }}
            >
              {t('save')}
            </Button>
          </>
        }
      >
        {editArea && <Input label={t('areaName')} value={editArea.name} onChange={(e) => setEditArea({ ...editArea, name: e.target.value })} maxLength={60} />}
      </Dialog>

      <Dialog
        open={!!deleteArea}
        onClose={() => setDeleteArea(null)}
        title={t('deleteAreaTitle', { name: deleteArea?.name ?? '' })}
        description={t('deleteAreaBody')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteArea(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant="danger"
              loading={removeArea.isPending}
              onClick={async () => {
                if (!deleteArea) return;
                try {
                  await removeArea.mutateAsync(deleteArea);
                  setDeleteArea(null);
                } catch (err) {
                  onError(err);
                }
              }}
            >
              {t('delete')}
            </Button>
          </>
        }
      />
    </div>
  );
}
