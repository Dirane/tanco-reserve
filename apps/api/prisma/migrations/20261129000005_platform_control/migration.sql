-- Platform control plane (spec: "Platform control plane: Tanco operators", RBAC "Platform Admin").
-- Platform admins are Tanco staff, not members of a business. MFA is required to use the console.
ALTER TABLE "User" ADD COLUMN "isPlatformAdmin" BOOLEAN NOT NULL DEFAULT false;

-- Suspension by the platform (abuse, billing, compliance). The previous status is restored on reactivation.
ALTER TABLE "Restaurant" ADD COLUMN "suspendedAt" TIMESTAMPTZ(3);
ALTER TABLE "Restaurant" ADD COLUMN "suspendedReason" TEXT;
ALTER TABLE "Restaurant" ADD COLUMN "suspendedFrom" "RestaurantStatus";
