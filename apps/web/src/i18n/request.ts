import { getRequestConfig } from 'next-intl/server';

/** Single-locale setup (no locale routing). Add locales here later. */
export default getRequestConfig(async () => {
  const locale = 'en';
  return {
    locale,
    timeZone: 'UTC',
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});
