-- Platform staff privileges and the platform activity log.
ALTER TABLE "User" ADD COLUMN "platformPermissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- Existing platform admins keep full access.
UPDATE "User" SET "platformPermissions" = ARRAY['tenants.view', 'tenants.suspend', 'staff.manage', 'activity.view']
WHERE "isPlatformAdmin";

CREATE TABLE "PlatformAuditLog" (
  "id"       TEXT NOT NULL,
  "actorId"  TEXT NOT NULL,
  "action"   TEXT NOT NULL,
  "entity"   TEXT NOT NULL,
  "entityId" TEXT NOT NULL,
  "before"   JSONB,
  "after"    JSONB,
  "at"       TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformAuditLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PlatformAuditLog_at_idx" ON "PlatformAuditLog"("at");

-- Not tenant data: the request role (RLS-bound) never needs it; only the system role reads and writes it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tanco_app') THEN
    EXECUTE 'REVOKE ALL ON "PlatformAuditLog" FROM tanco_app';
  END IF;
END $$;
