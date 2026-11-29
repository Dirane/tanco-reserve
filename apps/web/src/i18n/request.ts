import { getRequestConfig } from 'next-intl/server';

type Messages = Record<string, unknown>;

/** Deep merge so feature message files can extend an existing namespace. */
function merge(a: Messages, b: Messages): Messages {
  const out: Messages = { ...a };
  for (const [k, v] of Object.entries(b)) {
    const prev = out[k];
    out[k] =
      prev && typeof prev === 'object' && !Array.isArray(prev) && v && typeof v === 'object' && !Array.isArray(v)
        ? merge(prev as Messages, v as Messages)
        : v;
  }
  return out;
}

/**
 * Single-locale setup (no locale routing). Messages are split by feature area
 * (en.json core, en.public.json booking flows, en.dashboard.json staff screens) and merged here.
 */
export default getRequestConfig(async () => {
  const locale = 'en';
  const [core, pub, dash] = await Promise.all([
    import(`../../messages/${locale}.json`),
    import(`../../messages/${locale}.public.json`),
    import(`../../messages/${locale}.dashboard.json`),
  ]);
  return {
    locale,
    timeZone: 'UTC',
    messages: merge(merge(core.default as Messages, pub.default as Messages), dash.default as Messages),
  };
});
