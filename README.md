# Tanco Reserve

Multi-tenant restaurant reservations platform (MVP). Diners book from a hosted page or an embeddable widget;
staff run service from a tablet dashboard. Every third party (payments, email, SMS, calendar, login) works today in
**simulated mode** and switches to the real provider by setting keys in `.env`.

| | |
|---|---|
| Booking page | http://localhost:3000/bella-trattoria |
| Staff dashboard | http://localhost:3000/login — `owner@demo.tanco` (MFA code in Dev Inbox), `manager@demo.tanco`, `host@demo.tanco` · password `demo1234` |
| Dev Inbox (simulated email/SMS) | http://localhost:3000/dev/inbox |
| Widget demo | http://localhost:3000/widget/demo.html |
| API | http://localhost:3001 (`/health`, `/ready`) |

## Requirements
Node ≥ 22, pnpm ≥ 10, PostgreSQL ≥ 14 (with `btree_gist`, `citext` — included in standard builds).

## Quick start
```bash
pnpm install
pnpm db:setup          # creates roles tanco / tanco_app / tanco_worker and database "tanco"
cp apps/api/.env.example apps/api/.env   # then set JWT_SECRET and ENCRYPTION_KEY (openssl rand -hex 32)
cp apps/web/.env.example apps/web/.env.local
pnpm db:migrate && pnpm db:seed
pnpm dev               # shared (watch) + API :3001 + web :3000 + background worker
```
Run pieces separately with `pnpm dev:api`, `pnpm dev:worker`, `pnpm dev:web`.

## Tests
```bash
pnpm test              # shared engine + API (real PostgreSQL, fresh test DB per run)
pnpm typecheck && pnpm lint
pnpm test:e2e          # Playwright against the running stack (pnpm dev first)
```

## Architecture
```mermaid
flowchart LR
  D[Diner: hosted page / widget iframe] --> W[Next.js web :3000]
  S[Staff dashboard] --> W
  W --> A[NestJS API :3001]
  A -->|tenantTx + RLS| P[(PostgreSQL)]
  A -->|OutboxEvent same tx| P
  K[Worker: pg-boss] -->|relay, emails, reminders, hold expiry, calendar| P
  K --> I[Ports: Payment · Email · SMS · Calendar]
  A --> I
  I -->|simulated| P
  I -.->|live keys| X[Stripe · SES/SMTP · Twilio · Google Calendar · Auth0]
```

## Documentation
- [docs/api-contract.md](docs/api-contract.md): every endpoint
- [docs/modules](docs/modules): one page per module (00 foundation → 10 integration & verification)
- [docs/decisions.md](docs/decisions.md): architecture decisions
- [CLAUDE.md](CLAUDE.md): engineering rules
