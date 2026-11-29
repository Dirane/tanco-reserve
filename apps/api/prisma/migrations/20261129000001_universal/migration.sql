-- Phase 2: universal booking models (docs/universal-design.md §3).
-- CreateEnum
CREATE TYPE "BookingModel" AS ENUM ('TABLE_PARTY', 'TIME_SLOT', 'CAPACITY_SESSION', 'RESOURCE_WINDOW', 'NIGHTLY_STAY');

-- CreateEnum
CREATE TYPE "PriceUnit" AS ENUM ('FLAT', 'PER_PERSON', 'PER_UNIT_TIME', 'PER_NIGHT');

-- CreateEnum
CREATE TYPE "PaymentMode" AS ENUM ('FREE', 'PAY_ON_ARRIVAL', 'DEPOSIT', 'FULL_PREPAY');

-- CreateEnum
CREATE TYPE "ResourceType" AS ENUM ('STAFF', 'ROOM', 'CHAIR', 'BAY', 'EQUIPMENT', 'VEHICLE', 'COURT', 'DESK', 'VENUE', 'UNIT', 'OTHER');

-- CreateEnum
CREATE TYPE "SessionStatus" AS ENUM ('SCHEDULED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "WaitlistStatus" AS ENUM ('WAITING', 'OFFERED', 'BOOKED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "WebhookDeliveryStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'DEAD');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ReservationStatus" ADD VALUE 'PENDING_APPROVAL';
ALTER TYPE "ReservationStatus" ADD VALUE 'CHECKED_IN';
ALTER TYPE "ReservationStatus" ADD VALUE 'REJECTED';

-- AlterTable
ALTER TABLE "Reservation" ADD COLUMN     "approvalExpiresAt" TIMESTAMPTZ(3),
ADD COLUMN     "approvedAt" TIMESTAMPTZ(3),
ADD COLUMN     "checkIn" TEXT,
ADD COLUMN     "checkOut" TEXT,
ADD COLUMN     "checkedInAt" TIMESTAMPTZ(3),
ADD COLUMN     "currency" TEXT,
ADD COLUMN     "customFields" JSONB,
ADD COLUMN     "durationMinutes" INTEGER,
ADD COLUMN     "model" "BookingModel" NOT NULL DEFAULT 'TABLE_PARTY',
ADD COLUMN     "priceMinor" INTEGER,
ADD COLUMN     "quote" JSONB,
ADD COLUMN     "rejectReason" TEXT,
ADD COLUMN     "serviceId" TEXT,
ADD COLUMN     "sessionId" TEXT;

-- AlterTable
ALTER TABLE "Restaurant" ADD COLUMN     "industry" TEXT NOT NULL DEFAULT 'restaurant';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "failedLogins" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lockedUntil" TIMESTAMPTZ(3),
ADD COLUMN     "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "Service" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT,
    "model" "BookingModel" NOT NULL,
    "durationMinutes" INTEGER NOT NULL DEFAULT 60,
    "maxDurationMinutes" INTEGER,
    "bufferBeforeMinutes" INTEGER NOT NULL DEFAULT 0,
    "bufferAfterMinutes" INTEGER NOT NULL DEFAULT 0,
    "slotIntervalMinutes" INTEGER NOT NULL DEFAULT 15,
    "priceMinor" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "priceUnit" "PriceUnit" NOT NULL DEFAULT 'FLAT',
    "taxRateBps" INTEGER NOT NULL DEFAULT 0,
    "paymentMode" "PaymentMode" NOT NULL DEFAULT 'PAY_ON_ARRIVAL',
    "depositMinor" INTEGER,
    "depositPercent" INTEGER,
    "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
    "maxQuantity" INTEGER NOT NULL DEFAULT 1,
    "minNights" INTEGER NOT NULL DEFAULT 1,
    "maxNights" INTEGER NOT NULL DEFAULT 30,
    "checkInTime" TEXT NOT NULL DEFAULT '15:00',
    "checkOutTime" TEXT NOT NULL DEFAULT '11:00',
    "minNoticeMinutes" INTEGER NOT NULL DEFAULT 60,
    "maxDaysAhead" INTEGER NOT NULL DEFAULT 90,
    "cancelCutoffMinutes" INTEGER NOT NULL DEFAULT 1440,
    "fulfillment" TEXT NOT NULL DEFAULT 'IN_PERSON',
    "intakeFields" JSONB NOT NULL DEFAULT '[]',
    "onlineBookable" BOOLEAN NOT NULL DEFAULT true,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Service_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Resource" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "type" "ResourceType" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "userId" TEXT,
    "capacity" INTEGER NOT NULL DEFAULT 1,
    "attributes" JSONB NOT NULL DEFAULT '{}',
    "color" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Resource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceResource" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'primary',

    CONSTRAINT "ServiceResource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResourceHours" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,

    CONSTRAINT "ResourceHours_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Blackout" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "resourceId" TEXT,
    "startAt" TIMESTAMPTZ(3) NOT NULL,
    "endAt" TIMESTAMPTZ(3) NOT NULL,
    "reason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Blackout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "resourceId" TEXT,
    "startAt" TIMESTAMPTZ(3) NOT NULL,
    "endAt" TIMESTAMPTZ(3) NOT NULL,
    "capacity" INTEGER NOT NULL,
    "status" "SessionStatus" NOT NULL DEFAULT 'SCHEDULED',
    "note" TEXT,
    "seriesId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResourceAllocation" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "reservationId" TEXT,
    "sessionId" TEXT,
    "resourceId" TEXT NOT NULL,
    "period" tstzrange NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResourceAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RateOverride" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "priceMinor" INTEGER NOT NULL,

    CONSTRAINT "RateOverride_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaitlistEntry" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "serviceId" TEXT,
    "sessionId" TEXT,
    "date" TEXT NOT NULL,
    "partySize" INTEGER NOT NULL,
    "preferredFrom" TEXT,
    "preferredTo" TEXT,
    "name" TEXT NOT NULL,
    "email" CITEXT,
    "phone" TEXT,
    "note" TEXT,
    "status" "WaitlistStatus" NOT NULL DEFAULT 'WAITING',
    "token" TEXT NOT NULL,
    "offerReservationId" TEXT,
    "offerExpiresAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "WaitlistEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookEndpoint" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "description" TEXT,
    "events" TEXT[] DEFAULT ARRAY['*']::TEXT[],
    "secretEnc" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "WebhookEndpoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookDelivery" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "endpointId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "WebhookDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastStatusCode" INTEGER,
    "lastError" TEXT,
    "nextAttemptAt" TIMESTAMPTZ(3),
    "deliveredAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebhookDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Service_restaurantId_active_idx" ON "Service"("restaurantId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "Service_restaurantId_name_key" ON "Service"("restaurantId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Resource_restaurantId_name_key" ON "Resource"("restaurantId", "name");

-- CreateIndex
CREATE INDEX "ServiceResource_restaurantId_idx" ON "ServiceResource"("restaurantId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceResource_serviceId_resourceId_role_key" ON "ServiceResource"("serviceId", "resourceId", "role");

-- CreateIndex
CREATE INDEX "ResourceHours_resourceId_weekday_idx" ON "ResourceHours"("resourceId", "weekday");

-- CreateIndex
CREATE INDEX "Blackout_restaurantId_startAt_idx" ON "Blackout"("restaurantId", "startAt");

-- CreateIndex
CREATE INDEX "Session_restaurantId_startAt_idx" ON "Session"("restaurantId", "startAt");

-- CreateIndex
CREATE INDEX "Session_serviceId_startAt_idx" ON "Session"("serviceId", "startAt");

-- CreateIndex
CREATE INDEX "ResourceAllocation_restaurantId_resourceId_idx" ON "ResourceAllocation"("restaurantId", "resourceId");

-- CreateIndex
CREATE INDEX "ResourceAllocation_reservationId_idx" ON "ResourceAllocation"("reservationId");

-- CreateIndex
CREATE UNIQUE INDEX "RateOverride_serviceId_date_key" ON "RateOverride"("serviceId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "WaitlistEntry_token_key" ON "WaitlistEntry"("token");

-- CreateIndex
CREATE INDEX "WaitlistEntry_restaurantId_status_date_idx" ON "WaitlistEntry"("restaurantId", "status", "date");

-- CreateIndex
CREATE INDEX "WebhookEndpoint_restaurantId_idx" ON "WebhookEndpoint"("restaurantId");

-- CreateIndex
CREATE INDEX "WebhookDelivery_status_nextAttemptAt_idx" ON "WebhookDelivery"("status", "nextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "WebhookDelivery_endpointId_eventId_key" ON "WebhookDelivery"("endpointId", "eventId");

-- CreateIndex
CREATE INDEX "Reservation_sessionId_idx" ON "Reservation"("sessionId");

-- CreateIndex
CREATE INDEX "Reservation_restaurantId_serviceId_startAt_idx" ON "Reservation"("restaurantId", "serviceId", "startAt");

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Service" ADD CONSTRAINT "Service_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Resource" ADD CONSTRAINT "Resource_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceResource" ADD CONSTRAINT "ServiceResource_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceResource" ADD CONSTRAINT "ServiceResource_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResourceHours" ADD CONSTRAINT "ResourceHours_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResourceAllocation" ADD CONSTRAINT "ResourceAllocation_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResourceAllocation" ADD CONSTRAINT "ResourceAllocation_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResourceAllocation" ADD CONSTRAINT "ResourceAllocation_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RateOverride" ADD CONSTRAINT "RateOverride_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_endpointId_fkey" FOREIGN KEY ("endpointId") REFERENCES "WebhookEndpoint"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------- Safety rules for the new tables ----------
ALTER TABLE "ResourceAllocation"
  ADD CONSTRAINT no_resource_double_booking
  EXCLUDE USING gist ("restaurantId" WITH =, "resourceId" WITH =, period WITH &&)
  WHERE (active);

ALTER TABLE "ResourceAllocation"
  ADD CONSTRAINT resource_allocation_period_valid CHECK (NOT isempty(period) AND lower(period) < upper(period)),
  ADD CONSTRAINT resource_allocation_owner CHECK (("reservationId" IS NULL) <> ("sessionId" IS NULL));

ALTER TABLE "Reservation" DROP CONSTRAINT reservation_party_valid;
ALTER TABLE "Reservation" ADD CONSTRAINT reservation_party_valid CHECK ("partySize" BETWEEN 1 AND 500);

ALTER TABLE "Service"
  ADD CONSTRAINT service_numbers_valid CHECK (
    "durationMinutes" BETWEEN 5 AND 43200 AND "bufferBeforeMinutes" >= 0 AND "bufferAfterMinutes" >= 0
    AND "priceMinor" >= 0 AND "taxRateBps" BETWEEN 0 AND 10000 AND "maxQuantity" BETWEEN 1 AND 500
    AND "minNights" >= 1 AND "maxNights" >= "minNights"
    AND ("depositPercent" IS NULL OR "depositPercent" BETWEEN 1 AND 100)
    AND ("depositMinor" IS NULL OR "depositMinor" >= 0)
    AND ("maxDurationMinutes" IS NULL OR "maxDurationMinutes" >= "durationMinutes"));

ALTER TABLE "Session" ADD CONSTRAINT session_valid CHECK ("startAt" < "endAt" AND "capacity" BETWEEN 1 AND 500);
ALTER TABLE "Blackout" ADD CONSTRAINT blackout_valid CHECK ("startAt" < "endAt");
ALTER TABLE "RateOverride" ADD CONSTRAINT rate_valid CHECK ("priceMinor" >= 0);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'Service','Resource','ServiceResource','ResourceHours','Blackout','Session','ResourceAllocation',
    'RateOverride','WaitlistEntry','WebhookEndpoint','WebhookDelivery'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING ("restaurantId" = current_setting(''app.restaurant_id'', true)) WITH CHECK ("restaurantId" = current_setting(''app.restaurant_id'', true))',
      t);
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tanco_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO tanco_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tanco_worker') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO tanco_worker';
  END IF;
END $$;
