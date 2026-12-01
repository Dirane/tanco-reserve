-- Generic tenant naming: every business (any industry) is a Tenant, keyed by "tenantId".
-- Restaurant-specific tables (Area, DiningTable, TableAllocation, ServicePeriod, Closure) keep their names.
-- Renames only: no data is copied or rewritten.

ALTER TABLE "Restaurant" RENAME TO "Tenant";
ALTER TYPE "RestaurantStatus" RENAME TO "TenantStatus";

DO $$
DECLARE r record;
BEGIN
  -- The tenant key column on every tenant-scoped table.
  FOR r IN SELECT table_name FROM information_schema.columns
           WHERE table_schema = 'public' AND column_name = 'restaurantId' LOOP
    EXECUTE format('ALTER TABLE %I RENAME COLUMN "restaurantId" TO "tenantId"', r.table_name);
  END LOOP;

  -- Constraint names (and the indexes behind primary/unique keys) follow Prisma's naming convention.
  FOR r IN SELECT c.conname, t.relname FROM pg_constraint c
           JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
           WHERE n.nspname = 'public' AND (c.conname LIKE '%restaurantId%' OR c.conname LIKE 'Restaurant\_%') LOOP
    EXECUTE format('ALTER TABLE %I RENAME CONSTRAINT %I TO %I', r.relname, r.conname,
                   replace(replace(r.conname, 'restaurantId', 'tenantId'), 'Restaurant_', 'Tenant_'));
  END LOOP;

  -- Plain indexes.
  FOR r IN SELECT i.relname FROM pg_class i JOIN pg_namespace n ON n.oid = i.relnamespace
           WHERE i.relkind = 'i' AND n.nspname = 'public' AND (i.relname LIKE '%restaurantId%' OR i.relname LIKE 'Restaurant\_%') LOOP
    EXECUTE format('ALTER INDEX %I RENAME TO %I', r.relname,
                   replace(replace(r.relname, 'restaurantId', 'tenantId'), 'Restaurant_', 'Tenant_'));
  END LOOP;

  -- Row-level security compares against a per-transaction setting; it is now app.tenant_id.
  FOR r IN SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND policyname = 'tenant_isolation' LOOP
    EXECUTE format('DROP POLICY tenant_isolation ON %I', r.tablename);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING ("tenantId" = current_setting(''app.tenant_id'', true)) '
                   'WITH CHECK ("tenantId" = current_setting(''app.tenant_id'', true))', r.tablename);
  END LOOP;
END $$;
