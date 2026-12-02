-- Subscriptions (flat monthly plans, promotions, invoices), the booking occasion and the billing.manage privilege.

ALTER TABLE "Reservation" ADD COLUMN "occasion" TEXT;

CREATE TYPE "SubscriptionStatus" AS ENUM ('TRIALING', 'ACTIVE', 'CANCELED');
CREATE TYPE "PromotionKind" AS ENUM ('PERCENT', 'AMOUNT');

CREATE TABLE "SubscriptionPlan" (
  "id"          TEXT NOT NULL,
  "name"        TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "industry"    TEXT,
  "priceMinor"  INTEGER NOT NULL,
  "currency"    TEXT NOT NULL DEFAULT 'USD',
  "trialDays"   INTEGER NOT NULL DEFAULT 0,
  "features"    TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "highlighted" BOOLEAN NOT NULL DEFAULT false,
  "active"      BOOLEAN NOT NULL DEFAULT true,
  "sortOrder"   INTEGER NOT NULL DEFAULT 0,
  "createdAt"   TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "SubscriptionPlan_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SubscriptionPlan_price_check" CHECK ("priceMinor" >= 0),
  CONSTRAINT "SubscriptionPlan_trial_check" CHECK ("trialDays" >= 0)
);
CREATE INDEX "SubscriptionPlan_industry_active_idx" ON "SubscriptionPlan"("industry", "active");

CREATE TABLE "Promotion" (
  "id"              TEXT NOT NULL,
  "code"            TEXT NOT NULL,
  "description"     TEXT NOT NULL DEFAULT '',
  "kind"            "PromotionKind" NOT NULL,
  "value"           INTEGER NOT NULL,
  "durationMonths"  INTEGER,
  "planIds"         TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "startsAt"        TIMESTAMPTZ(3),
  "endsAt"          TIMESTAMPTZ(3),
  "maxRedemptions"  INTEGER,
  "redemptionCount" INTEGER NOT NULL DEFAULT 0,
  "active"          BOOLEAN NOT NULL DEFAULT true,
  "createdAt"       TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"       TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "Promotion_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Promotion_value_check" CHECK ("value" > 0 AND ("kind" <> 'PERCENT' OR "value" <= 100)),
  CONSTRAINT "Promotion_redemptions_check" CHECK ("maxRedemptions" IS NULL OR "redemptionCount" <= "maxRedemptions")
);
CREATE UNIQUE INDEX "Promotion_code_key" ON "Promotion"("code");

CREATE TABLE "Subscription" (
  "id"                 TEXT NOT NULL,
  "tenantId"           TEXT NOT NULL,
  "planId"             TEXT NOT NULL,
  "status"             "SubscriptionStatus" NOT NULL,
  "priceMinor"         INTEGER NOT NULL,
  "currency"           TEXT NOT NULL DEFAULT 'USD',
  "promotionId"        TEXT,
  "discountBillsLeft"  INTEGER,
  "usedPromotionIds"   TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "trialUsed"          BOOLEAN NOT NULL DEFAULT false,
  "currentPeriodStart" TIMESTAMPTZ(3) NOT NULL,
  "currentPeriodEnd"   TIMESTAMPTZ(3) NOT NULL,
  "cancelAtPeriodEnd"  BOOLEAN NOT NULL DEFAULT false,
  "canceledAt"         TIMESTAMPTZ(3),
  "createdAt"          TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"          TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Subscription_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Subscription_planId_fkey" FOREIGN KEY ("planId") REFERENCES "SubscriptionPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "Subscription_promotionId_fkey" FOREIGN KEY ("promotionId") REFERENCES "Promotion"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Subscription_tenantId_key" ON "Subscription"("tenantId");
CREATE INDEX "Subscription_status_currentPeriodEnd_idx" ON "Subscription"("status", "currentPeriodEnd");

CREATE TABLE "SubscriptionInvoice" (
  "id"             TEXT NOT NULL,
  "tenantId"       TEXT NOT NULL,
  "subscriptionId" TEXT NOT NULL,
  "planName"       TEXT NOT NULL,
  "periodStart"    TIMESTAMPTZ(3) NOT NULL,
  "periodEnd"      TIMESTAMPTZ(3) NOT NULL,
  "amountMinor"    INTEGER NOT NULL,
  "discountMinor"  INTEGER NOT NULL DEFAULT 0,
  "totalMinor"     INTEGER NOT NULL,
  "currency"       TEXT NOT NULL DEFAULT 'USD',
  "promotionCode"  TEXT,
  "status"         TEXT NOT NULL DEFAULT 'PAID',
  "paidAt"         TIMESTAMPTZ(3),
  "createdAt"      TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SubscriptionInvoice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SubscriptionInvoice_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  -- A bill is the price minus the discount. Nothing else is ever added.
  CONSTRAINT "SubscriptionInvoice_total_check" CHECK ("totalMinor" = "amountMinor" - "discountMinor" AND "totalMinor" >= 0)
);
CREATE UNIQUE INDEX "SubscriptionInvoice_subscriptionId_periodStart_key" ON "SubscriptionInvoice"("subscriptionId", "periodStart");
CREATE INDEX "SubscriptionInvoice_tenantId_createdAt_idx" ON "SubscriptionInvoice"("tenantId", "createdAt");

-- A business's subscription and bills are tenant data (row-level security, like every tenant table).
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['Subscription', 'SubscriptionInvoice'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING ("tenantId" = current_setting(''app.tenant_id'', true)) '
                   'WITH CHECK ("tenantId" = current_setting(''app.tenant_id'', true))', t);
  END LOOP;
END $$;

-- Plans are a price list (read-only for the request role). Promotions: the request role reads them and counts a
-- redemption when a business applies a code; Tanco staff manage both through the system role.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tanco_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "Subscription", "SubscriptionInvoice" TO tanco_app';
    EXECUTE 'REVOKE ALL ON "SubscriptionPlan", "Promotion" FROM tanco_app';
    EXECUTE 'GRANT SELECT ON "SubscriptionPlan", "Promotion" TO tanco_app';
    EXECUTE 'GRANT UPDATE ("redemptionCount", "updatedAt") ON "Promotion" TO tanco_app';
  END IF;
END $$;

-- Default plans for every business type (prices editable by Tanco staff).
INSERT INTO "SubscriptionPlan" ("id", "name", "description", "industry", "priceMinor", "trialDays", "features", "highlighted", "sortOrder", "updatedAt") VALUES
  ('plan_basic', 'Basic', 'Everything you need to take bookings online.', NULL, 2500, 14,
   ARRAY['Online booking page and website widget', 'Calendar and today view', 'Customer list with visit history', 'Email confirmations and reminders'], false, 0, CURRENT_TIMESTAMP),
  ('plan_core', 'Core', 'For busy teams that want fewer no-shows.', NULL, 5000, 14,
   ARRAY['Everything in Basic', 'Text message reminders', 'Waitlist', 'Deposits and online payments', 'Reports', 'Calendar sync'], true, 1, CURRENT_TIMESTAMP),
  ('plan_pro', 'Pro', 'For businesses that connect Tanco to other tools.', NULL, 10000, 14,
   ARRAY['Everything in Core', 'Webhooks and API access', 'Integrations', 'Custom branding on the booking page', 'Activity log', 'Priority support'], false, 2, CURRENT_TIMESTAMP);

-- Platform admins who manage staff also manage billing.
UPDATE "User" SET "platformPermissions" = array_append("platformPermissions", 'billing.manage')
WHERE "isPlatformAdmin" AND 'staff.manage' = ANY("platformPermissions") AND NOT ('billing.manage' = ANY("platformPermissions"));
