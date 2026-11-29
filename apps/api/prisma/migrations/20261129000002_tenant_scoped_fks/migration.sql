-- Tenant-scoped foreign keys (spec §15: "all foreign keys scoped to tenant").
-- Foreign key checks bypass RLS, so a plain FK would accept another tenant's guessed id.
-- These composite keys make PostgreSQL itself reject cross-tenant links.
-- Reservation.tableId has no FK: tables can be replaced (auto-populate) while past bookings remain;
-- the guarding TableAllocation row is tenant-scoped instead.
-- NOTE: raw SQL on purpose (Prisma cannot model them); keep this file when regenerating migrations.

CREATE UNIQUE INDEX "Service_tenant_id_key" ON "Service" ("restaurantId", "id");
CREATE UNIQUE INDEX "Resource_tenant_id_key" ON "Resource" ("restaurantId", "id");
CREATE UNIQUE INDEX "Session_tenant_id_key" ON "Session" ("restaurantId", "id");
CREATE UNIQUE INDEX "Reservation_tenant_id_key" ON "Reservation" ("restaurantId", "id");
CREATE UNIQUE INDEX "DiningTable_tenant_id_key" ON "DiningTable" ("restaurantId", "id");
CREATE UNIQUE INDEX "Guest_tenant_id_key" ON "Guest" ("restaurantId", "id");
CREATE UNIQUE INDEX "WebhookEndpoint_tenant_id_key" ON "WebhookEndpoint" ("restaurantId", "id");

ALTER TABLE "ServiceResource"
  ADD CONSTRAINT "ServiceResource_tenant_service_fk" FOREIGN KEY ("restaurantId", "serviceId") REFERENCES "Service" ("restaurantId", "id") ON DELETE CASCADE,
  ADD CONSTRAINT "ServiceResource_tenant_resource_fk" FOREIGN KEY ("restaurantId", "resourceId") REFERENCES "Resource" ("restaurantId", "id") ON DELETE CASCADE;
ALTER TABLE "ResourceHours"
  ADD CONSTRAINT "ResourceHours_tenant_resource_fk" FOREIGN KEY ("restaurantId", "resourceId") REFERENCES "Resource" ("restaurantId", "id") ON DELETE CASCADE;
ALTER TABLE "Session"
  ADD CONSTRAINT "Session_tenant_service_fk" FOREIGN KEY ("restaurantId", "serviceId") REFERENCES "Service" ("restaurantId", "id") ON DELETE CASCADE,
  ADD CONSTRAINT "Session_tenant_resource_fk" FOREIGN KEY ("restaurantId", "resourceId") REFERENCES "Resource" ("restaurantId", "id");
ALTER TABLE "ResourceAllocation"
  ADD CONSTRAINT "ResourceAllocation_tenant_resource_fk" FOREIGN KEY ("restaurantId", "resourceId") REFERENCES "Resource" ("restaurantId", "id") ON DELETE CASCADE,
  ADD CONSTRAINT "ResourceAllocation_tenant_reservation_fk" FOREIGN KEY ("restaurantId", "reservationId") REFERENCES "Reservation" ("restaurantId", "id") ON DELETE CASCADE,
  ADD CONSTRAINT "ResourceAllocation_tenant_session_fk" FOREIGN KEY ("restaurantId", "sessionId") REFERENCES "Session" ("restaurantId", "id") ON DELETE CASCADE;
ALTER TABLE "RateOverride"
  ADD CONSTRAINT "RateOverride_tenant_service_fk" FOREIGN KEY ("restaurantId", "serviceId") REFERENCES "Service" ("restaurantId", "id") ON DELETE CASCADE;
ALTER TABLE "Blackout"
  ADD CONSTRAINT "Blackout_tenant_resource_fk" FOREIGN KEY ("restaurantId", "resourceId") REFERENCES "Resource" ("restaurantId", "id") ON DELETE CASCADE;
ALTER TABLE "Reservation"
  ADD CONSTRAINT "Reservation_tenant_service_fk" FOREIGN KEY ("restaurantId", "serviceId") REFERENCES "Service" ("restaurantId", "id"),
  ADD CONSTRAINT "Reservation_tenant_session_fk" FOREIGN KEY ("restaurantId", "sessionId") REFERENCES "Session" ("restaurantId", "id"),
  ADD CONSTRAINT "Reservation_tenant_guest_fk" FOREIGN KEY ("restaurantId", "guestId") REFERENCES "Guest" ("restaurantId", "id");
ALTER TABLE "TableAllocation"
  ADD CONSTRAINT "TableAllocation_tenant_table_fk" FOREIGN KEY ("restaurantId", "tableId") REFERENCES "DiningTable" ("restaurantId", "id") ON DELETE CASCADE;
ALTER TABLE "WaitlistEntry"
  ADD CONSTRAINT "WaitlistEntry_tenant_service_fk" FOREIGN KEY ("restaurantId", "serviceId") REFERENCES "Service" ("restaurantId", "id") ON DELETE CASCADE,
  ADD CONSTRAINT "WaitlistEntry_tenant_session_fk" FOREIGN KEY ("restaurantId", "sessionId") REFERENCES "Session" ("restaurantId", "id") ON DELETE CASCADE;
ALTER TABLE "WebhookDelivery"
  ADD CONSTRAINT "WebhookDelivery_tenant_endpoint_fk" FOREIGN KEY ("restaurantId", "endpointId") REFERENCES "WebhookEndpoint" ("restaurantId", "id") ON DELETE CASCADE;
