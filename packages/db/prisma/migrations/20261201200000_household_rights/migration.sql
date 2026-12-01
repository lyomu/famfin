BEGIN;

-- D10 household rights workflow: ownership transfer (two-party, in-app accept, no
-- magic-link secrets), household closure (password reauth + typed-name confirmation,
-- blocked while any retention hold is active), and a logged request path for a member's
-- own export/erasure rights. Additive only.
--
-- Rollback: stop the API, then
--   ALTER TABLE households DROP COLUMN closed_at;
--   DROP TABLE data_rights_requests;
--   DROP TABLE ownership_transfers;
-- A closed household's data must be exported/backed up before any destructive rollback
-- that would otherwise lose the closure record.

ALTER TABLE "households" ADD COLUMN "closed_at" TIMESTAMPTZ(6);

CREATE TABLE "ownership_transfers" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "household_id" UUID NOT NULL REFERENCES "households"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "from_user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "to_user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolved_at" TIMESTAMPTZ(6),
  CONSTRAINT "ownership_transfer_status_valid" CHECK ("status" IN ('pending','accepted','declined','canceled')),
  CONSTRAINT "ownership_transfer_distinct_parties" CHECK ("from_user_id" <> "to_user_id")
);
-- At most one pending transfer per household at a time.
CREATE UNIQUE INDEX "one_pending_transfer_per_household" ON "ownership_transfers"("household_id")
  WHERE "status" = 'pending';
CREATE INDEX "ownership_transfers_to_user_id_status_idx" ON "ownership_transfers"("to_user_id","status");

CREATE TABLE "data_rights_requests" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "household_id" UUID REFERENCES "households"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "type" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolved_at" TIMESTAMPTZ(6),
  "note" TEXT,
  CONSTRAINT "data_rights_request_type_valid" CHECK ("type" IN ('erasure','export')),
  CONSTRAINT "data_rights_request_status_valid" CHECK ("status" IN ('pending','completed','declined','canceled'))
);
-- At most one open (pending) request of a given type per user: resubmission requires the
-- previous one to be resolved first, so requests cannot be used to spam an operator queue.
CREATE UNIQUE INDEX "one_pending_request_per_user_type" ON "data_rights_requests"("user_id","type")
  WHERE "status" = 'pending';
CREATE INDEX "data_rights_requests_status_requested_at_idx" ON "data_rights_requests"("status","requested_at");

COMMIT;
