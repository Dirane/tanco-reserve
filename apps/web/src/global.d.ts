import type core from '../messages/en.json';
import type booking from '../messages/en.public.json';
import type dashboard from '../messages/en.dashboard.json';

/** Messages are deep-merged at runtime (src/i18n/request.ts); the intersection types the merged result. */
declare module 'next-intl' {
  interface AppConfig {
    Messages: typeof core & typeof booking & typeof dashboard;
  }
}
