BEGIN;

-- Additive retention policy support. Rollback: stop the worker, then DROP TABLE
-- retention_holds only after exporting the hold register and obtaining legal review.
-- Restore the previous audit_events_immutable() body from the identity migration
-- before dropping this table. A code rollback alone is safe with the additive table retained.
CREATE TABLE "retention_holds" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "subject_type" TEXT NOT NULL,
  "subject_id" UUID NOT NULL,
  "reason" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" TIMESTAMPTZ(6),
  "released_at" TIMESTAMPTZ(6),
  CONSTRAINT "retention_holds_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "retention_holds_subject_type_chk" CHECK ("subject_type" IN ('household','audit_event','provider_event','outbox_event')),
  CONSTRAINT "retention_holds_reason_chk" CHECK (length(trim("reason")) > 0)
);
CREATE INDEX "retention_holds_subject_type_subject_id_released_at_idx"
  ON "retention_holds"("subject_type", "subject_id", "released_at");

-- D10 exception to the audit append-only rule: UPDATE/TRUNCATE remain forbidden;
-- DELETE is allowed only after two calendar years and when no active hold applies.
CREATE OR REPLACE FUNCTION "audit_events_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE'
     AND OLD.occurred_at < CURRENT_TIMESTAMP - INTERVAL '2 years'
     AND NOT EXISTS (
       SELECT 1 FROM retention_holds h
       WHERE h.released_at IS NULL
         AND (h.expires_at IS NULL OR h.expires_at > CURRENT_TIMESTAMP)
         AND ((h.subject_type = 'audit_event' AND h.subject_id = OLD.id)
           OR (h.subject_type = 'household' AND h.subject_id = OLD.household_id))
     ) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_events is append-only until D10 retention expires' USING ERRCODE = 'restrict_violation';
END;
$$;

COMMIT;
