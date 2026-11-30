BEGIN;

CREATE TABLE notification_preferences (
  user_id uuid PRIMARY KEY,
  bill_reminders boolean NOT NULL DEFAULT true,
  budget_alerts boolean NOT NULL DEFAULT true,
  billing_emails boolean NOT NULL DEFAULT true,
  product_updates boolean NOT NULL DEFAULT false,
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT notification_preferences_billing_emails_check CHECK (billing_emails),
  CONSTRAINT notification_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE
);

ALTER TABLE budgets ADD CONSTRAINT budgets_household_id_id_key UNIQUE (household_id, id);

CREATE TABLE budget_alert_state (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL,
  budget_id uuid NOT NULL,
  period_month date NOT NULL,
  threshold integer NOT NULL,
  notified_at timestamptz(6) NOT NULL,
  CONSTRAINT budget_alert_state_threshold_check CHECK (threshold IN (80, 100)),
  CONSTRAINT budget_alert_state_budget_id_period_month_threshold_key UNIQUE (budget_id, period_month, threshold),
  CONSTRAINT budget_alert_state_household_id_fkey FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT budget_alert_state_household_id_budget_id_fkey FOREIGN KEY (household_id, budget_id) REFERENCES budgets(household_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX budget_alert_state_household_id_period_month_idx ON budget_alert_state(household_id, period_month);

COMMIT;

-- Rollback/recovery: stop the worker and API, preserve outbox and notification logs for audit,
-- then drop budget_alert_state, notification_preferences and budgets_household_id_id_key in
-- a transaction only after confirming no alert state needs recovery. Reapply via migrate deploy.
