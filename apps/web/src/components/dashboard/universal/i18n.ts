'use client';
import { useTranslations } from 'next-intl';

/**
 * Translator for keys that live in messages/en.dashboard.json.
 * `src/global.d.ts` types messages from en.json only, so keys added in the dashboard file are not in
 * the generated key union. This wrapper keeps runtime behaviour identical (next-intl merges all files
 * in src/i18n/request.ts) and only loosens the key type.
 */
export type Values = Record<string, string | number | Date>;
export interface LooseT {
  (key: string, values?: Values): string;
  rich: (key: string, values?: Record<string, unknown>) => React.ReactNode;
  has: (key: string) => boolean;
}

export function useDT(namespace: string): LooseT {
  return useTranslations(namespace as never) as unknown as LooseT;
}
