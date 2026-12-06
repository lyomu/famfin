BEGIN;
CREATE TABLE support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  subject text NOT NULL CHECK (length(btrim(subject)) BETWEEN 1 AND 160),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','awaiting_customer','resolved')),
  created_at timestamptz(6) NOT NULL DEFAULT now(), updated_at timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX support_tickets_user_id_updated_at_idx ON support_tickets(user_id, updated_at);
CREATE TABLE support_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ticket_id uuid NOT NULL REFERENCES support_tickets(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  author_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  author_kind text NOT NULL CHECK (author_kind IN ('customer','founder')),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 5000), created_at timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX support_messages_ticket_id_created_at_id_idx ON support_messages(ticket_id, created_at, id);
CREATE TABLE announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160), body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 5000),
  email_enabled boolean NOT NULL DEFAULT false, status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','canceled','archived')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0), starts_at timestamptz(6) NOT NULL, expires_at timestamptz(6) NOT NULL,
  published_at timestamptz(6), created_at timestamptz(6) NOT NULL DEFAULT now(), updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CHECK (expires_at > starts_at), CHECK (status <> 'published' OR published_at IS NOT NULL)
);
CREATE INDEX announcements_status_starts_at_expires_at_idx ON announcements(status, starts_at, expires_at);
CREATE TABLE announcement_campaigns (
  id uuid PRIMARY KEY REFERENCES announcements(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  title text NOT NULL, body text NOT NULL, created_at timestamptz(6) NOT NULL DEFAULT now()
);
CREATE TABLE campaign_recipients (
  campaign_id uuid NOT NULL REFERENCES announcement_campaigns(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE, queued_at timestamptz(6),
  PRIMARY KEY (campaign_id, user_id)
);
CREATE INDEX campaign_recipients_queued_at_campaign_id_idx ON campaign_recipients(queued_at, campaign_id);
CREATE TABLE announcement_dismissals (
  announcement_id uuid NOT NULL REFERENCES announcements(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  created_at timestamptz(6) NOT NULL DEFAULT now(), PRIMARY KEY(announcement_id, user_id)
);
CREATE FUNCTION protect_campaign_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Campaign snapshots are immutable'; END $$;
CREATE TRIGGER campaign_snapshot_immutable BEFORE UPDATE OR DELETE ON announcement_campaigns FOR EACH ROW EXECUTE FUNCTION protect_campaign_snapshot();
CREATE FUNCTION protect_announcement_content() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' AND
    (NEW.title, NEW.body, NEW.email_enabled, NEW.starts_at, NEW.expires_at, NEW.published_at, NEW.created_by)
    IS DISTINCT FROM (OLD.title, OLD.body, OLD.email_enabled, OLD.starts_at, OLD.expires_at, OLD.published_at, OLD.created_by)
  THEN RAISE EXCEPTION 'Published announcement content is immutable'; END IF;
  IF OLD.status <> 'draft' AND NEW.status = 'draft' THEN RAISE EXCEPTION 'Cannot return to draft'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER announcement_content_immutable BEFORE UPDATE ON announcements FOR EACH ROW EXECUTE FUNCTION protect_announcement_content();
CREATE FUNCTION protect_campaign_recipient() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Campaign audience is immutable'; END IF;
  IF (NEW.campaign_id, NEW.user_id) IS DISTINCT FROM (OLD.campaign_id, OLD.user_id)
    OR (OLD.queued_at IS NOT NULL AND NEW.queued_at IS DISTINCT FROM OLD.queued_at)
  THEN RAISE EXCEPTION 'Campaign audience is immutable'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER campaign_recipient_immutable BEFORE UPDATE OR DELETE ON campaign_recipients FOR EACH ROW EXECUTE FUNCTION protect_campaign_recipient();
CREATE FUNCTION protect_campaign_audience_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM announcements WHERE id=NEW.campaign_id AND status='draft')
  THEN RAISE EXCEPTION 'Cannot extend a published audience'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER campaign_audience_frozen BEFORE INSERT ON campaign_recipients FOR EACH ROW EXECUTE FUNCTION protect_campaign_audience_insert();
COMMIT;
