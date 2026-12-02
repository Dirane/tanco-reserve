-- Platform administration: internal notes, payment reminders, last sign-in, new privileges.

ALTER TABLE "User" ADD COLUMN "lastLoginAt" TIMESTAMPTZ(3);

CREATE TABLE "PlatformNote" (
  "id"         TEXT NOT NULL,
  "businessId" TEXT NOT NULL,
  "authorId"   TEXT NOT NULL,
  "body"       TEXT NOT NULL,
  "at"         TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformNote_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlatformNote_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "PlatformNote_businessId_at_idx" ON "PlatformNote"("businessId", "at");

CREATE TABLE "BillingReminder" (
  "id"         TEXT NOT NULL,
  "businessId" TEXT NOT NULL,
  "kind"       TEXT NOT NULL,
  "actorId"    TEXT,
  "recipients" INTEGER NOT NULL,
  "periodEnd"  TIMESTAMPTZ(3),
  "at"         TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BillingReminder_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BillingReminder_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "BillingReminder_businessId_at_idx" ON "BillingReminder"("businessId", "at");
CREATE INDEX "BillingReminder_kind_periodEnd_idx" ON "BillingReminder"("kind", "periodEnd");

-- Tanco staff data: the request role (row-level security) never reads or writes it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tanco_app') THEN
    EXECUTE 'REVOKE ALL ON "PlatformNote", "BillingReminder" FROM tanco_app';
  END IF;
END $$;

-- Admins who manage staff get the new privileges; staff who view businesses can help their owners.
UPDATE "User" SET "platformPermissions" = array_append("platformPermissions", 'reports.view')
WHERE "isPlatformAdmin" AND 'staff.manage' = ANY("platformPermissions") AND NOT ('reports.view' = ANY("platformPermissions"));
UPDATE "User" SET "platformPermissions" = array_append("platformPermissions", 'tenants.support')
WHERE "isPlatformAdmin" AND 'tenants.view' = ANY("platformPermissions") AND NOT ('tenants.support' = ANY("platformPermissions"));
