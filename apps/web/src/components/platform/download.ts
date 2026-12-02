import { apiFetch } from '@/lib/api';

/** Download a CSV export from the platform API (authenticated fetch, then a local file save). */
export async function downloadCsv(path: string, filename: string, query?: Record<string, string | undefined>) {
  const text = await apiFetch<string>(path, { query, headers: { Accept: 'text/csv' } });
  const url = URL.createObjectURL(new Blob([typeof text === 'string' ? text : ''], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
