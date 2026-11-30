# Tanco Reserve

Multi-tenant, multi-industry reservations platform. Customers book from a hosted page or an embeddable widget;
businesses run their day from a staff dashboard. One engine covers every canonical booking model from the specification:

| Model | Example businesses | What the customer picks |
|---|---|---|
| `TABLE_PARTY` | restaurants, cafés | date, time, party size |
| `TIME_SLOT` | salons, dental, consultants, car services | service, optional staff member, time (staff + room booked together) |
| `CAPACITY_SESSION` | fitness classes, tutoring, tours | a scheduled session and seats |
| `RESOURCE_WINDOW` | bike / equipment / venue rental | date, start, duration, quantity |
| `NIGHTLY_STAY` | hotels, short stays | check-in and check-out dates, rooms |

Every third party (payments, email, SMS, calendar, login) works today in **simulated mode** and switches to the real
provider by setting keys in `.env`.

## Demo (after `pnpm db:seed`)
Password for every login: `demo1234`. `owner@demo.tanco` owns every business (MFA code appears in the Dev Inbox).

| Business | Booking page | Model | Manager login |
|---|---|---|---|
| Bella Trattoria | http://localhost:3000/bella-trattoria | TABLE_PARTY | `manager@demo.tanco` (also `host@demo.tanco`) |
| Luxe Hair Studio | http://localhost:3000/luxe-hair-studio | TIME_SLOT, deposit on colour | `manager@salon.demo.tanco` |
| Bright Smile Dental | http://localhost:3000/bright-smile-dental | TIME_SLOT provider + room, approval | `manager@dental.demo.tanco` |
| Peak Fitness | http://localhost:3000/peak-fitness | CAPACITY_SESSION classes | `manager@fitness.demo.tanco` |
| Harbor View Inn | http://localhost:3000/harbor-view-inn | NIGHTLY_STAY, 20 % deposit, weekend rates | `manager@hotel.demo.tanco` |
| City Bike Rentals | http://localhost:3000/city-bike-rentals | RESOURCE_WINDOW hourly | `manager@bikes.demo.tanco` |
| Sparkle Auto Spa | http://localhost:3000/sparkle-auto-spa | TIME_SLOT bay + technician, intake field | `manager@auto.demo.tanco` |

| | |
|---|---|
| Staff dashboard | http://localhost:3000/login · new business: http://localhost:3000/signup |
| Tanco platform console | http://localhost:3000/platform · `admin@tanco.demo` (MFA code in the Dev Inbox) |
| Dev Inbox (simulated email / SMS / webhooks) | http://localhost:3000/dev/inbox |
| Widget demo | http://localhost:3000/widget/demo.html |
| API · interactive reference | http://localhost:3001/docs (`/openapi.json`, `/health`, `/ready`) |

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
pnpm test              # shared engine + API integration (real PostgreSQL, fresh test DB per run) + web unit
pnpm typecheck && pnpm lint
pnpm test:e2e          # Playwright + axe against the running stack; start the API with RATE_LIMIT_HOLDS=10000 RATE_LIMIT_LOGIN=1000 RATE_LIMIT_LOOKUP=1000
pnpm --filter @tanco/api docs:generate   # regenerate docs/openapi.json + docs/api-reference.md (fails on undocumented routes)
```
System-wide suites: `apps/api/test/system-tenant-isolation.test.ts` (RLS + every route with guessed ids),
`system-input-fuzz.test.ts` (hostile input on every route), `security-*.test.ts`, `universal-concurrency.test.ts`,
`config-production.test.ts`. See [docs/modules/15-system-testing-and-security.md](docs/modules/15-system-testing-and-security.md).

## Architecture
```mermaid
flowchart LR
  C[Customer: hosted page / widget iframe] --> W[Next.js web :3000]
  S[Staff dashboard] --> W
  W --> A[NestJS API :3001]
  A -->|tenantTx + RLS| P[(PostgreSQL\nexclusion constraints)]
  A -->|OutboxEvent same tx| P
  K[Worker: pg-boss] -->|relay, notifications, reminders, hold expiry, waitlist offers, webhooks, calendar| P
  K --> I[Ports: Payment · Email · SMS · Calendar]
  K --> H[Customer webhooks\nHMAC-signed, SSRF-guarded]
  A --> I
  I -.->|live keys| X[Stripe · SES/SMTP · Twilio · Google Calendar · Auth0]
```

## Documentation
- **New developer? Start with [docs/developer-handover.md](docs/developer-handover.md)** (concepts, logins, code, database, changing the API, going live with real keys) and its video `../Tanco_Reserve_Developer_Handover.mp4`
- [packages/sdk/README.md](packages/sdk/README.md): `@tanco/sdk` typed client and webhook verification
- [docs/api-reference.md](docs/api-reference.md) + [docs/openapi.json](docs/openapi.json): every endpoint with real captured examples
- [docs/universal-design.md](docs/universal-design.md): booking models, data model, state machine, pricing
- [docs/modules](docs/modules): one page per module (00 foundation → 16 production readiness)
- [docs/operations.md](docs/operations.md): deploy, configure, monitor, back up, respond to incidents
- [docs/decisions.md](docs/decisions.md): architecture decisions · [docs/PROGRESS.md](docs/PROGRESS.md): build tracker
- [CLAUDE.md](CLAUDE.md): engineering rules
