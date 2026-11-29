'use client';
import { useTranslations, type NamespaceKeys, type NestedKeyOf, type _Translator } from 'next-intl';
import type publicMessages from '../../../../../messages/en.public.json';

/** Messages owned by the public booking UI (deep-merged over en.json by src/i18n/request.ts). */
export type PublicMessages = typeof publicMessages;
export type PublicNamespace = NamespaceKeys<PublicMessages, NestedKeyOf<PublicMessages>>;
export type PublicT<NS extends PublicNamespace> = _Translator<PublicMessages, NS>;

/**
 * `useTranslations` typed against en.public.json. The global next-intl AppConfig only knows en.json,
 * so this keeps message keys type-checked for the booking strings without touching global types.
 */
export function usePublicT<NS extends PublicNamespace>(namespace: NS): PublicT<NS> {
  return useTranslations(namespace as never) as unknown as PublicT<NS>;
}
