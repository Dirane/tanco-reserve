-- Prepaid billing periods and paid checkout for subscriptions.

ALTER TABLE "Subscription" ADD COLUMN "termMonths" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Subscription" ADD COLUMN "termDiscountPercent" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "BillingTerm" (
  "months"          INTEGER NOT NULL,
  "discountPercent" INTEGER NOT NULL DEFAULT 0,
  "active"          BOOLEAN NOT NULL DEFAULT true,
  "updatedAt"       TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BillingTerm_pkey" PRIMARY KEY ("months"),
  CONSTRAINT "BillingTerm_check" CHECK ("months" BETWEEN 1 AND 36 AND "discountPercent" BETWEEN 0 AND 50)
);
INSERT INTO "BillingTerm" ("months", "discountPercent") VALUES (1, 0), (3, 5), (6, 10), (12, 15);

CREATE TYPE "CheckoutStatus" AS ENUM ('OPEN', 'PAID', 'EXPIRED', 'FAILED');

CREATE TABLE "SubscriptionCheckout" (
  "id"                  TEXT NOT NULL,
  "tenantId"            TEXT NOT NULL,
  "planId"              TEXT NOT NULL,
  "planName"            TEXT NOT NULL,
  "months"              INTEGER NOT NULL,
  "termDiscountPercent" INTEGER NOT NULL DEFAULT 0,
  "promotionId"         TEXT,
  "promotionCode"       TEXT,
  "priceMinor"          INTEGER NOT NULL,
  "subtotalMinor"       INTEGER NOT NULL,
  "termDiscountMinor"   INTEGER NOT NULL DEFAULT 0,
  "promoDiscountMinor"  INTEGER NOT NULL DEFAULT 0,
  "promoMonths"         INTEGER NOT NULL DEFAULT 0,
  "totalMinor"          INTEGER NOT NULL,
  "bonusDays"           INTEGER NOT NULL DEFAULT 0,
  "currency"            TEXT NOT NULL DEFAULT 'USD',
  "status"              "CheckoutStatus" NOT NULL DEFAULT 'OPEN',
  "sessionId"           TEXT,
  "checkoutUrl"         TEXT,
  "providerEventIds"    TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "expiresAt"           TIMESTAMPTZ(3) NOT NULL,
  "paidAt"              TIMESTAMPTZ(3),
  "createdById"         TEXT,
  "createdAt"           TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"           TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "SubscriptionCheckout_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SubscriptionCheckout_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  -- What is paid is the subtotal minus the discounts. Nothing else is ever added.
  CONSTRAINT "SubscriptionCheckout_total_check" CHECK (
    "subtotalMinor" = "priceMinor" * "months" AND
    "totalMinor" = "subtotalMinor" - "termDiscountMinor" - "promoDiscountMinor" AND "totalMinor" >= 0)
);
CREATE UNIQUE INDEX "SubscriptionCheckout_sessionId_key" ON "SubscriptionCheckout"("sessionId");
CREATE INDEX "SubscriptionCheckout_tenantId_createdAt_idx" ON "SubscriptionCheckout"("tenantId", "createdAt");

ALTER TABLE "SubscriptionCheckout" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SubscriptionCheckout" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "SubscriptionCheckout" USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tanco_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON "SubscriptionCheckout" TO tanco_app';
    EXECUTE 'REVOKE ALL ON "BillingTerm" FROM tanco_app';
    EXECUTE 'GRANT SELECT ON "BillingTerm" TO tanco_app';
  END IF;
END $$;
