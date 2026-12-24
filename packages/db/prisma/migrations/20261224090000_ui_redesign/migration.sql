-- UI redesign: profile photos, platform display currency, timed suspension, forced reset, ticket category.
-- Additive only. No existing financial, membership or subscription row is rewritten.
BEGIN;
ALTER TABLE users
  ADD COLUMN suspended_until timestamptz(6),
  ADD COLUMN suspension_reason text,
  ADD COLUMN password_reset_required_at timestamptz(6),
  ADD CONSTRAINT users_suspension_chk CHECK (status = 'disabled' OR (suspended_until IS NULL AND suspension_reason IS NULL));
CREATE INDEX users_suspended_until_idx ON users(suspended_until);
CREATE TABLE user_avatars (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  mime text NOT NULL CHECK (mime IN ('image/jpeg','image/png')),
  data bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 65536),
  updated_at timestamptz(6) NOT NULL DEFAULT now()
);
-- Display label only: household amounts are never converted and subscription billing stays KES.
CREATE TABLE platform_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  currency text NOT NULL DEFAULT 'KES' CHECK (currency IN ('KES','USD')),
  updated_by uuid REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  updated_at timestamptz(6) NOT NULL DEFAULT now()
);
INSERT INTO platform_settings (id) VALUES (1);
ALTER TABLE support_tickets ADD COLUMN category text
  CHECK (category IN ('account','billing','transactions','household','other'));
COMMIT;
