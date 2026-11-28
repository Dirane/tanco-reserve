# @tanco/web

Next.js 16 app for Tanco Reserve: diner booking pages, embeddable widget, staff dashboard and dev inbox.

```bash
pnpm --filter @tanco/web dev        # http://localhost:3000 (API expected on :3001)
pnpm --filter @tanco/web typecheck
pnpm --filter @tanco/web lint
pnpm --filter @tanco/web build
pnpm --filter @tanco/web test:e2e   # full stack must be running + seeded
```

Full documentation: [`docs/modules/09-web-app.md`](../../docs/modules/09-web-app.md).
UI copy lives in `messages/en.json` (next-intl, single locale, typed keys via `src/global.d.ts`).
