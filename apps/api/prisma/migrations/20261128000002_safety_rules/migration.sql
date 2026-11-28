-- Safety rules enforced by PostgreSQL itself (Build Guide, Stage 2).
-- 1) A table can never be double-booked.
-- 2) One restaurant can never read or write another restaurant's rows (RLS).

CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "TableAllocation"
  ADD CONSTRAINT no_double_booking
  EXCLUDE USING gist ("restaurantId" WITH =, "tableId" WITH =, period WITH &&)
  WHERE (active);

ALTER TABLE "TableAllocation"
  ADD CONSTRAINT allocation_period_valid CHECK (NOT isempty(period) AND lower(period) < upper(period));

ALTER TABLE "Reservation"
  ADD CONSTRAINT reservation_times_valid CHECK ("startAt" < "endAt"),
  ADD CONSTRAINT reservation_party_valid CHECK ("partySize" BETWEEN 1 AND 50);

ALTER TABLE "DiningTable"
  ADD CONSTRAINT table_seats_valid CHECK ("minSeats" >= 1 AND "minSeats" <= "maxSeats");

-- Row-level security on every tenant table.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'Membership','Area','DiningTable','ServicePeriod','Closure','BookingRules','Guest',
    'Reservation','TableAllocation','OutboxEvent','AuditLog','Notification','IdempotencyKey',
    'Payment','CalendarConnection','CalendarEventLink'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING ("restaurantId" = current_setting(''app.restaurant_id'', true)) WITH CHECK ("restaurantId" = current_setting(''app.restaurant_id'', true))',
      t);
  END LOOP;
END $$;

-- Least-privilege runtime roles (created by scripts/db-setup.sh):
--   tanco_app    : API requests, RLS enforced
--   tanco_worker : background jobs and cross-tenant lookups, BYPASSRLS
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tanco_app') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA public TO tanco_app';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO tanco_app';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO tanco_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tanco_worker') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA public TO tanco_worker';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO tanco_worker';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO tanco_worker';
  END IF;
END $$;
