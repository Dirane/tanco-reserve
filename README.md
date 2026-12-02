# Tanco Reserve

Multi-tenant, multi-industry reservations platform. Customers book from a hosted page or an embeddable widget;
businesses run their day from a staff dashboard; Tanco operators manage tenants from a platform console.
One engine covers every booking model:

| Model | Example businesses | What the customer picks |
|---|---|---|
| `TABLE_PARTY` | restaurants, cafés | date, time, party size |
| `TIME_SLOT` | salons, medical, consultants, car services | service, optional staff member, time |
| `CAPACITY_SESSION` | fitness classes, tutoring, tours | a scheduled session and seats |
| `RESOURCE_WINDOW` | bike / equipment / venue rental | date, start, duration, quantity |
| `NIGHTLY_STAY` | hotels, short stays | check-in and check-out dates, rooms |

Every third party (payments, email, SMS, calendar, sign-in) runs in **simulated mode** out of the box and switches to
the real provider by setting keys in `apps/api/.env` (see [Integrations](#integrations)).

## Repository layout

```
apps/api        NestJS API (:3001) + pg-boss background worker, Prisma schema and migrations
apps/web        Next.js app (:3000): booking pages, widget, staff dashboard, platform console, dev inbox
packages/shared Types, zod schemas and the availability / pricing engine shared by API and web
packages/sdk    @tanco/sdk: typed API client + webhook signature verification
scripts         db-setup.sh (local PostgreSQL roles and database)
infra           Deployment notes (AWS)
```

## Requirements

| Tool | Version | Notes |
|---|---|---|
| Node.js | 22 or newer | `node -v` |
| pnpm | 10 or newer | `corepack enable` installs the version pinned in `package.json` |
| PostgreSQL | 14 or newer | needs the `btree_gist` and `citext` extensions (included in standard builds) |

PostgreSQL options:
- macOS: `brew install postgresql@16 && brew services start postgresql@16`
- Ubuntu/Debian: `sudo apt install postgresql` (run the setup step below with `PGSUPERUSER=postgres`)
- Docker: `docker run -d --name tanco-pg -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:16`
  (then use `PGSUPERUSER=postgres PGPASSWORD=postgres PGHOST=localhost`)

## First-time setup

Run from the repository root.

```bash
# 1. Dependencies
pnpm install

# 2. Database roles and the "tanco" database (idempotent, safe to re-run)
pnpm db:setup                      # uses your OS user as the PostgreSQL superuser
# PGSUPERUSER=postgres pnpm db:setup   # if your superuser is "postgres"

# 3. Environment files
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
# In apps/api/.env set JWT_SECRET and ENCRYPTION_KEY to fresh values (openssl rand -hex 32 for each)

# 4. Build the shared packages, generate the Prisma client, migrate and seed
pnpm --filter @tanco/shared --filter @tanco/sdk build
pnpm --filter @tanco/api db:generate
pnpm db:migrate
pnpm db:seed                       # demo businesses and logins (development only)

# 5. Run everything: API :3001, web :3000, background worker
pnpm dev
```

Run the pieces separately with `pnpm dev:api`, `pnpm dev:worker` and `pnpm dev:web`. The worker is required for
emails/SMS, reminders, hold expiry, waitlist offers and webhooks.

Check it works: http://localhost:3001/ready reports `"status":"ready"` and http://localhost:3000 shows the landing page.

## Database

### Roles: why there are three

`pnpm db:setup` creates three PostgreSQL roles. Each has its own connection string in `apps/api/.env`:

| Role | Env var | Used by | Rights |
|---|---|---|---|
| `tanco` | `DATABASE_URL` | Prisma migrations, seed | owns the schema |
| `tanco_app` | `APP_DATABASE_URL` | API requests | data only; **row-level security** limits every query to one tenant |
| `tanco_worker` | `SYSTEM_DATABASE_URL` | background worker, cross-tenant jobs | data only; bypasses RLS |

Tenant isolation is enforced by PostgreSQL itself: each tenant table has a `tenantId` column and a
`tenant_isolation` policy, and the API sets `app.tenant_id` inside each request's transaction. A bug in a query
therefore cannot leak another business's data.

### Applying migrations

Migrations live in `apps/api/prisma/migrations` and are applied in name order. They are plain SQL, reviewed and
committed with the code.

| Command | When | What it does |
|---|---|---|
| `pnpm db:migrate` | after every `git pull`, in CI, in production | `prisma migrate deploy`: applies pending migrations, never drops data, never prompts |
| `pnpm --filter @tanco/api db:migrate:dev --name <change>` | while developing a schema change | diffs `schema.prisma` against the database and writes a new migration folder |
| `pnpm --filter @tanco/api db:reset` | local only, to start over | **drops all data**, re-applies every migration, re-seeds |
| `pnpm --filter @tanco/api exec prisma migrate status` | any time | lists applied and pending migrations |

After pulling code that changes `schema.prisma`, run `pnpm --filter @tanco/api db:generate && pnpm db:migrate`.

### Changing the schema

1. Edit `apps/api/prisma/schema.prisma`.
2. Generate a migration: `pnpm --filter @tanco/api db:migrate:dev --name add_service_color`.
3. Open the generated `migration.sql` and add whatever Prisma can't express:
   - **New tenant table**: give it a `tenantId` column, then enable RLS and add the policy (copy the pattern
     from `20261129000001_universal/migration.sql`):
     ```sql
     ALTER TABLE "MyTable" ENABLE ROW LEVEL SECURITY;
     ALTER TABLE "MyTable" FORCE ROW LEVEL SECURITY;
     CREATE POLICY tenant_isolation ON "MyTable"
       USING ("tenantId" = current_setting('app.tenant_id', true))
       WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
     ```
     Grants for `tanco_app` and `tanco_worker` are automatic (default privileges).
   - Check constraints, exclusion constraints (double-booking guards) and partial indexes.
4. Apply it locally (`db:migrate:dev` already did) and run `pnpm --filter @tanco/api test`. Tests build a fresh
   database from all migrations, and `system-tenant-isolation.test.ts` fails if a tenant table is missing its policy.
5. Commit `schema.prisma` and the migration folder together. **Never edit a migration that has already been
   applied anywhere else**; add a new one instead.

Production rules: migrations must be backward compatible with the code still running (add a column → deploy code →
drop the old column in a later release). `migrate deploy` runs as a one-off job before the new API starts (the
`migrate` service in `docker-compose.prod.yml`). Take a database snapshot before a release that changes data.

### Seed data

`pnpm db:seed` loads the demo businesses below. It is for development and demos only; never run it in production.

## Demo logins (after `pnpm db:seed`)

Password for every login: `demo1234`. `owner@demo.tanco` owns every business except Sushi Kaze (`sushi.owner@demo.tanco`). MFA codes appear in the Dev Inbox.

Tanco staff privileges (assigned per person in the console's **Staff** tab): `tenants.view` (see businesses), `tenants.suspend` (suspend/reactivate), `staff.manage` (add staff, change privileges), `activity.view` (platform activity log). Levels are shortcuts: Support, Operations, Admin, or a custom mix.

| Business | Booking page | Model | Manager login |
|---|---|---|---|
| Bella Trattoria | http://localhost:3000/bella-trattoria | TABLE_PARTY | `manager@demo.tanco` (also `host@demo.tanco`) |
| Luxe Hair Studio | http://localhost:3000/luxe-hair-studio | TIME_SLOT, deposit on colour | `manager@salon.demo.tanco` |
| Bright Smile Clinic | http://localhost:3000/bright-smile-clinic | TIME_SLOT provider + room, approval | `manager@clinic.demo.tanco` |
| Peak Fitness | http://localhost:3000/peak-fitness | CAPACITY_SESSION classes | `manager@fitness.demo.tanco` |
| Harbor View Inn | http://localhost:3000/harbor-view-inn | NIGHTLY_STAY, 20 % deposit | `manager@hotel.demo.tanco` |
| City Bike Rentals | http://localhost:3000/city-bike-rentals | RESOURCE_WINDOW hourly | `manager@bikes.demo.tanco` |
| Sparkle Auto Spa | http://localhost:3000/sparkle-auto-spa | TIME_SLOT bay + technician | `manager@auto.demo.tanco` |

| | |
|---|---|
| Staff dashboard | http://localhost:3000/login · new business: http://localhost:3000/signup |
| Tanco platform console | http://localhost:3000/platform (MFA required) · `admin@tanco.demo` (Admin: everything) · `support@tanco.demo` (Support: view businesses, help their admins) |
| Dev Inbox (simulated email / SMS / webhooks) | http://localhost:3000/dev/inbox |
| Widget demo | http://localhost:3000/widget/demo.html |
| API reference | http://localhost:3001/docs (`/openapi.json`, `/health`, `/ready`) |

## Tests

```bash
pnpm test                 # shared engine, API integration tests (real PostgreSQL), web unit, SDK
pnpm typecheck && pnpm lint
pnpm test:e2e             # Playwright + axe; needs the stack running (see below)
```

- API tests create and migrate their own database per run (`TEST_DB_NAME`, default `tanco_test`), so they never
  touch your dev data. Run one file: `TEST_DB_NAME=tanco_test_x pnpm --filter @tanco/api test -- test/<file>`.
- For e2e, start the API with relaxed rate limits:
  `RATE_LIMIT_HOLDS=10000 RATE_LIMIT_SEARCH=10000 RATE_LIMIT_LOGIN=1000 RATE_LIMIT_LOOKUP=1000 pnpm dev:api`.

## Changing the API

1. Request/response schemas go in `packages/shared` (zod) and are used by both the API and web.
2. Add the route in the matching `apps/api/src/<module>` controller. Public API is snake_case, admin API camelCase,
   and errors always use `{ error: { code, message, details, request_id } }`.
3. Add or extend a test in `apps/api/test`.
4. Add the call to `apps/api/docs-gen/scenario.ts`, then run `pnpm --filter @tanco/api docs:generate`. This rewrites
   `apps/api/openapi.json` (served at `/docs`) from real recorded traffic, and fails if any route is undocumented.
5. If clients use the endpoint, add it to `packages/sdk` (the contract test `apps/api/test/sdk-contract.test.ts`
   runs the SDK against the real API).
6. Breaking changes need a new version path (`/v2/...`) or a new webhook event version (`*.v2`), never an in-place change.

## Integrations

Set the mode and keys in `apps/api/.env`, then restart the API and worker.

| Integration | Mode variable | Keys |
|---|---|---|
| Payments (Stripe) | `PAYMENT_MODE=stripe` | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`; point a Stripe webhook at `<API_PUBLIC_URL>/v1/webhooks/payments/stripe` |
| Email | `EMAIL_MODE=smtp` or `ses` | `SMTP_URL` or `SES_REGION` (+ AWS credentials), `EMAIL_FROM` |
| SMS (Twilio) | `SMS_MODE=twilio` | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` |
| Google Calendar | `CALENDAR_MODE=google` | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` |
| Staff sign-in (OIDC, e.g. Auth0) | `AUTH_MODE=oidc` | `OIDC_ISSUER`, `OIDC_AUDIENCE` |
| Breached-password check | `PASSWORD_BREACH_CHECK=pwned` | none (free Pwned Passwords range API; only a 5-character hash prefix leaves the server, fails open) |
| Maps on booking pages | (web) | `NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY` in `apps/web/.env.local`, restricted to the Maps Embed API and your domains |

### Subscriptions

Businesses pay one flat price for their plan, with no booking fees, per-guest fees or other charges
(`packages/shared/src/billing.ts`, `apps/api/src/billing`).

**Getting started** (`/get-started`, every "Get started" link): 1. choose business type and plan → 2. create the
account → 3. set up (the setup wizard) → 4. Plan & payment: choose the billing period (1, 3, 6 or 12 months by default;
longer periods carry a discount) and an optional promotion code, then pay on the payment provider's hosted page →
go live. Going live needs a paid plan.

**Payment security**
- The browser sends only the plan, the period and the code; the API works out every amount (`quoteTerm`, the same
  formula the page uses to show prices) and creates the hosted checkout.
- The plan starts only when the provider's signed webhook (`POST /v1/webhooks/payments/{provider}`, the same verified,
  de-duplicated endpoint as booking deposits) confirms the payment and the paid amount matches. Returning to the
  success page grants nothing; the page polls `GET /v1/admin/billing/checkouts/{id}`.
- Owners only; checkouts are tenant data (row-level security); return addresses are fixed paths, never from the client;
  an open checkout is reused for 30 minutes.

**Plans and prices** (platform console → Billing, privilege `billing.manage`): plans per business type (a type's own
plans replace the defaults for it), prices, free days added to a first paid period, comparison-table features,
billing periods and their discounts, promotion codes (percent or amount, for N months or every month, dates, plan
list, use limit; demo code `WELCOME20`). Price and period changes apply to new payments; subscribers keep what they
bought.

**Owners** (dashboard → Plan & billing): pay for a plan, switch plan (applies at once, new price from the next
renewal), add a code, cancel (keeps working to the end of the paid period) or resume, and see bills.
Renewals repeat the same period and are billed hourly by the worker (`renew-subscriptions`).
Payments go through the simulated provider in development (`/sim/checkout/…`), Stripe Checkout with `PAYMENT_MODE=stripe`.

### Platform console (`/platform`)

An admin dashboard for Tanco staff (MFA required), with a side menu filtered by each person's privileges:
- **Overview**: businesses, monthly revenue, collected in 30 days, paying / without a plan, bookings; revenue and
  sign-ups per month; businesses that need attention (renewing soon, plans ending, signed up but unpaid).
- **Businesses**: search and filter by status, business type and plan state; open a business for its plan and bills,
  team, internal notes, reminder history and platform actions. Actions: suspend / reactivate (`tenants.suspend`),
  reset an owner's or manager's password (`tenants.support`: a temporary password is emailed to them only, they are
  signed out everywhere and choose a new password at the next sign-in), add free days, end at period end or keep the
  plan (`billing.manage`), and payment reminders.
- **Subscriptions**: every plan and renewal; select businesses to email payment reminders (the reminder fits each
  plan: finish paying, renewal coming up, plan ending, plan ended; not twice in 24 hours unless forced). The worker
  also sends renewal and plan-ending notices 7 days ahead and nudges businesses unpaid after 3 days
  (`billing-reminders`, daily).
- **Plans & pricing**, **Reports** (revenue by month, plan and business type; sign-ups; bookings) with CSV exports of
  businesses, bills and the activity log (`reports.view`; spreadsheet-safe, never customer details), **Staff**, **Activity**.

Every change is recorded in the business's audit log (actor PLATFORM) and the platform activity log.

### Password policy

Follows NIST SP 800-63B-4 and OWASP ASVS 5, defined once in `packages/shared/src/password.ts` and enforced by the API
(sign-up, password change) with the same live checklist in the web forms:
- at least 15 characters, up to 64 (and 72 bytes, the bcrypt limit); spaces and any language allowed, NFKC-normalised;
- no composition rules (no forced symbols, digits or capitals) and no scheduled password expiry;
- rejects common, repetitive and sequential passwords, and passwords made of the user's name, email or business name;
- optionally rejects passwords found in data breaches (`PASSWORD_BREACH_CHECK=pwned`);
- bcrypt hashing, login lockout after repeated failures, rate limits, optional MFA (required for Tanco operators).

With `NODE_ENV=production` the API refuses to start with simulated sign-in or payments, a `JWT_SECRET`
shorter than 48 characters, or non-https origins.
Secrets belong in a secret manager or an untracked `.env.production`, never in git.

## Production

`docker-compose.prod.yml` builds the API, worker and web images, runs migrations as a one-off `migrate` job, then
starts the services. Provide an `.env.production` with the variables from `apps/api/.env.example` and set
`NEXT_PUBLIC_API_URL`. The roles from `scripts/db-setup.sh` must exist in the production database (create them with
strong passwords and update the three connection strings).

## Troubleshooting

| Symptom | Fix |
|---|---|
| `role "tanco" does not exist` | run `pnpm db:setup` (with `PGSUPERUSER=postgres` if needed) |
| `extension "btree_gist" is not available` | install the PostgreSQL contrib package (`postgresql-contrib`) |
| `Cannot find module '@tanco/shared'` or `@tanco/sdk` | `pnpm --filter @tanco/shared --filter @tanco/sdk build` |
| Prisma client out of date after a pull | `pnpm --filter @tanco/api db:generate && pnpm db:migrate` |
| `/docs` shows "API specification not found" | run the API from the repo or `apps/api`; the spec is `apps/api/openapi.json` |
| No emails or reminders arrive | the worker isn't running: `pnpm dev:worker` |
