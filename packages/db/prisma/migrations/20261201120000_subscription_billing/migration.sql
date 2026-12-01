-- Phase 5 rollback: stop API/worker, confirm no paid records need preservation, then drop
-- provider_events, payment_attempts, invoices, billing_profiles in that order. Paid
-- subscription state must be recovered from a backup before any destructive rollback.
BEGIN;
CREATE TABLE "billing_profiles" (
  "household_id" UUID PRIMARY KEY REFERENCES "households"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "billing_phone" TEXT,
  "renewal_opt_in" BOOLEAN NOT NULL DEFAULT false,
  "renewal_opt_in_at" TIMESTAMPTZ(6),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "billing_phone_format" CHECK ("billing_phone" IS NULL OR "billing_phone" ~ '^254[17][0-9]{8}$'),
  CONSTRAINT "renewal_consent_recorded" CHECK ((NOT "renewal_opt_in") OR ("renewal_opt_in_at" IS NOT NULL AND "billing_phone" IS NOT NULL))
);
CREATE TABLE "invoices" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "household_id" UUID NOT NULL REFERENCES "households"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "plan_code" TEXT NOT NULL,
  "amount" NUMERIC(14,2) NOT NULL,
  "currency" TEXT NOT NULL,
  "period_days" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "period_start" TIMESTAMPTZ(6),
  "period_end" TIMESTAMPTZ(6),
  "created_by_user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "invoice_amount_positive" CHECK ("amount" > 0),
  CONSTRAINT "invoice_period_valid" CHECK (("period_start" IS NULL AND "period_end" IS NULL) OR ("period_start" IS NOT NULL AND "period_end" > "period_start")),
  CONSTRAINT "invoice_paid_period" CHECK ("status" <> 'paid' OR "period_end" IS NOT NULL),
  CONSTRAINT "invoice_status_valid" CHECK ("status" IN ('pending','paid','failed','void')),
  CONSTRAINT "invoice_currency_valid" CHECK ("currency" = 'KES'),
  CONSTRAINT "invoice_plan_valid" CHECK ("plan_code" IN ('monthly','annual')),
  CONSTRAINT "invoice_period_days_valid" CHECK ("period_days" IN (30,365)),
  CONSTRAINT "invoices_household_id_id_key" UNIQUE ("household_id","id")
);
CREATE UNIQUE INDEX "one_pending_invoice_per_household" ON "invoices"("household_id") WHERE "status" = 'pending';
CREATE INDEX "invoices_household_id_created_at_idx" ON "invoices"("household_id", "created_at" DESC);
CREATE TABLE "payment_attempts" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "household_id" UUID NOT NULL REFERENCES "households"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "invoice_id" UUID NOT NULL,
  "provider" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'initiated',
  "msisdn_masked" TEXT NOT NULL,
  "merchant_request_id" TEXT,
  "checkout_request_id" TEXT,
  "receipt_number" TEXT,
  "result_code" TEXT,
  "result_desc" TEXT,
  "initiated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "next_check_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completed_at" TIMESTAMPTZ(6),
  CONSTRAINT "payment_attempts_household_id_invoice_id_fkey" FOREIGN KEY ("household_id","invoice_id") REFERENCES "invoices"("household_id","id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payment_attempt_provider_valid" CHECK ("provider" IN ('fake','mpesa')),
  CONSTRAINT "payment_attempt_status_valid" CHECK ("status" IN ('initiated','pending','succeeded','failed','cancelled','timeout','reconciling'))
);
CREATE UNIQUE INDEX "payment_attempts_provider_checkout_request_id_key" ON "payment_attempts"("provider","checkout_request_id");
CREATE UNIQUE INDEX "payment_attempts_provider_receipt_number_key" ON "payment_attempts"("provider","receipt_number");
CREATE UNIQUE INDEX "one_open_attempt_per_invoice" ON "payment_attempts"("invoice_id") WHERE "status" IN ('initiated','pending','reconciling');
CREATE INDEX "payment_attempts_household_id_initiated_at_idx" ON "payment_attempts"("household_id","initiated_at" DESC);
CREATE INDEX "payment_attempts_status_initiated_at_idx" ON "payment_attempts"("status","initiated_at");
CREATE INDEX "payment_attempts_status_next_check_at_idx" ON "payment_attempts"("status","next_check_at");
CREATE TABLE "provider_events" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "provider" TEXT NOT NULL,
  "checkout_request_id" TEXT,
  "dedupe_hash" TEXT NOT NULL UNIQUE,
  "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processed_at" TIMESTAMPTZ(6),
  "outcome" TEXT,
  "payload" JSONB NOT NULL DEFAULT '{}',
  CONSTRAINT "provider_event_provider_valid" CHECK ("provider" IN ('fake','mpesa')),
  CONSTRAINT "provider_event_outcome_valid" CHECK ("outcome" IS NULL OR "outcome" IN ('applied','duplicate','mismatch','unknown','rejected','reconciling'))
);
CREATE INDEX "provider_events_processed_at_received_at_idx" ON "provider_events"("processed_at","received_at");
COMMIT;
