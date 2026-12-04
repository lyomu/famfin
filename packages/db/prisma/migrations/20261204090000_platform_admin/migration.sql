BEGIN;
ALTER TYPE "OtpPurpose" ADD VALUE IF NOT EXISTS 'admin_login';
ALTER TABLE households ADD COLUMN suspended_at TIMESTAMPTZ(6), ADD COLUMN suspension_reason TEXT;
ALTER TABLE households ADD CONSTRAINT household_suspension_reason CHECK ((suspended_at IS NULL AND suspension_reason IS NULL) OR (suspended_at IS NOT NULL AND suspension_reason IS NOT NULL AND length(suspension_reason) BETWEEN 1 AND 500));
CREATE TABLE platform_owner (
 id INTEGER PRIMARY KEY DEFAULT 1 CHECK(id=1), user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
 granted_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(), revoked_at TIMESTAMPTZ(6)
);
CREATE TABLE admin_sessions (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(), last_seen_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
 expires_at TIMESTAMPTZ(6) NOT NULL, reauthenticated_at TIMESTAMPTZ(6) NOT NULL, revoked_at TIMESTAMPTZ(6),
 CHECK(expires_at > created_at)
);
CREATE INDEX admin_sessions_user_id_revoked_at_idx ON admin_sessions(user_id, revoked_at);
CREATE TABLE admin_refresh_tokens (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), session_id UUID NOT NULL REFERENCES admin_sessions(id) ON DELETE CASCADE,
 digest TEXT NOT NULL UNIQUE, consumed_at TIMESTAMPTZ(6)
);
CREATE INDEX admin_refresh_tokens_session_id_idx ON admin_refresh_tokens(session_id);
CREATE TABLE privacy_reviews (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), request_id UUID NOT NULL REFERENCES data_rights_requests(id) ON DELETE RESTRICT,
 actor_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT, decision TEXT NOT NULL CHECK(decision IN ('review','approve','decline','complete_external')),
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500), evidence_reference TEXT,
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(), CHECK(decision <> 'complete_external' OR (evidence_reference IS NOT NULL AND length(evidence_reference) BETWEEN 1 AND 200))
);
CREATE INDEX privacy_reviews_request_id_created_at_idx ON privacy_reviews(request_id,created_at);
COMMIT;
