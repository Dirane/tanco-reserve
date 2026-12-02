-- What each plan includes, for the plan comparison table (keys from PLAN_FEATURE_GROUPS in @tanco/shared).
ALTER TABLE "SubscriptionPlan" ADD COLUMN "includes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

UPDATE "SubscriptionPlan" SET "includes" = ARRAY['booking_page', 'occasions', 'calendar', 'team', 'email_reminders', 'guest_profiles']
WHERE "id" = 'plan_basic' AND "includes" = ARRAY[]::TEXT[];
UPDATE "SubscriptionPlan" SET "includes" = ARRAY['booking_page', 'occasions', 'online_payments', 'waitlist', 'calendar', 'team', 'email_reminders', 'sms_reminders', 'calendar_sync', 'reports', 'guest_profiles']
WHERE "id" = 'plan_core' AND "includes" = ARRAY[]::TEXT[];
UPDATE "SubscriptionPlan" SET "includes" = ARRAY['booking_page', 'occasions', 'online_payments', 'waitlist', 'custom_branding', 'calendar', 'team', 'email_reminders', 'sms_reminders', 'calendar_sync', 'reports', 'guest_profiles', 'activity_log', 'webhooks_api', 'integrations', 'priority_support']
WHERE "id" = 'plan_pro' AND "includes" = ARRAY[]::TEXT[];
