-- Explicit transaction: a failed statement must not leave a partially applied migration.
BEGIN;
ALTER TABLE transactions ADD CONSTRAINT transactions_household_id_id_key UNIQUE (household_id,id);
ALTER TABLE transactions ADD CONSTRAINT transactions_source_pair_check CHECK ((source_type IS NULL) = (source_id IS NULL));
ALTER TABLE transactions ADD CONSTRAINT transactions_source_type_check CHECK (source_type IS NULL OR source_type IN ('bill_payment','debt_repayment'));

CREATE TABLE goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), household_id uuid NOT NULL,
  created_by_user_id uuid NOT NULL, name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  target numeric(14,2) NOT NULL CHECK (target > 0), target_date date,
  opening_saved numeric(14,2) NOT NULL CHECK (opening_saved >= 0),
  saved numeric(14,2) NOT NULL CHECK (saved >= 0 AND saved <= target),
  archived_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT goals_household_id_id_key UNIQUE (household_id,id),
  CONSTRAINT goals_household_id_fkey FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT goals_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX goals_household_id_archived_at_idx ON goals(household_id,archived_at);

CREATE TABLE goal_contributions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), household_id uuid NOT NULL, goal_id uuid NOT NULL,
  actor_user_id uuid NOT NULL, amount numeric(14,2) NOT NULL CHECK (amount > 0), date date NOT NULL,
  reversed_at timestamptz, reversed_by_user_id uuid, reversal_reason text CHECK (char_length(reversal_reason) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT goal_contributions_household_id_fkey FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT goal_contributions_household_id_goal_id_fkey FOREIGN KEY (household_id,goal_id) REFERENCES goals(household_id,id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT goal_contributions_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT goal_contributions_reversed_by_user_id_fkey FOREIGN KEY (reversed_by_user_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX goal_contributions_household_id_goal_id_created_at_idx ON goal_contributions(household_id,goal_id,created_at DESC);

CREATE TABLE debts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), household_id uuid NOT NULL,
  created_by_user_id uuid NOT NULL, name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  original numeric(14,2) NOT NULL CHECK (original > 0),
  opening_balance numeric(14,2) NOT NULL CHECK (opening_balance >= 0 AND opening_balance <= original),
  balance numeric(14,2) NOT NULL CHECK (balance >= 0 AND balance <= opening_balance),
  monthly_payment numeric(14,2) NOT NULL CHECK (monthly_payment >= 0), due_date date NOT NULL,
  archived_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT debts_household_id_id_key UNIQUE (household_id,id),
  CONSTRAINT debts_household_id_fkey FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT debts_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX debts_household_id_archived_at_idx ON debts(household_id,archived_at);

CREATE TABLE debt_repayments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), household_id uuid NOT NULL, debt_id uuid NOT NULL,
  actor_user_id uuid NOT NULL, amount numeric(14,2) NOT NULL CHECK (amount > 0), date date NOT NULL,
  method text NOT NULL CHECK (method IN ('M-Pesa','Bank','Cash','Card','Other')),
  transaction_id uuid NOT NULL UNIQUE, reversed_at timestamptz, reversed_by_user_id uuid,
  reversal_reason text CHECK (char_length(reversal_reason) <= 200), created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT debt_repayments_household_id_transaction_id_key UNIQUE (household_id,transaction_id),
  CONSTRAINT debt_repayments_household_id_fkey FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT debt_repayments_household_id_debt_id_fkey FOREIGN KEY (household_id,debt_id) REFERENCES debts(household_id,id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT debt_repayments_household_id_transaction_id_fkey FOREIGN KEY (household_id,transaction_id) REFERENCES transactions(household_id,id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT debt_repayments_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT debt_repayments_reversed_by_user_id_fkey FOREIGN KEY (reversed_by_user_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX debt_repayments_household_id_debt_id_created_at_idx ON debt_repayments(household_id,debt_id,created_at DESC);

CREATE TABLE bills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), household_id uuid NOT NULL, created_by_user_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  category_id uuid NOT NULL, category_type "CategoryType" NOT NULL DEFAULT 'expense' CHECK (category_type = 'expense'),
  amount numeric(14,2) NOT NULL CHECK (amount > 0), due_date date NOT NULL, archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bills_household_id_id_key UNIQUE (household_id,id),
  CONSTRAINT bills_household_id_fkey FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT bills_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT bills_household_id_category_id_category_type_fkey FOREIGN KEY (household_id,category_id,category_type) REFERENCES categories(household_id,id,type) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX bills_household_id_due_date_archived_at_idx ON bills(household_id,due_date,archived_at);

CREATE TABLE bill_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), household_id uuid NOT NULL, bill_id uuid NOT NULL,
  actor_user_id uuid NOT NULL, amount numeric(14,2) NOT NULL CHECK (amount > 0), paid_date date NOT NULL,
  method text NOT NULL CHECK (method IN ('M-Pesa','Bank','Cash','Card','Other')),
  transaction_id uuid NOT NULL UNIQUE, reversed_at timestamptz, reversed_by_user_id uuid,
  reversal_reason text CHECK (char_length(reversal_reason) <= 200), created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bill_payments_household_id_transaction_id_key UNIQUE (household_id,transaction_id),
  CONSTRAINT bill_payments_household_id_fkey FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT bill_payments_household_id_bill_id_fkey FOREIGN KEY (household_id,bill_id) REFERENCES bills(household_id,id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT bill_payments_household_id_transaction_id_fkey FOREIGN KEY (household_id,transaction_id) REFERENCES transactions(household_id,id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT bill_payments_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT bill_payments_reversed_by_user_id_fkey FOREIGN KEY (reversed_by_user_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX bill_payments_household_id_bill_id_created_at_idx ON bill_payments(household_id,bill_id,created_at DESC);
CREATE UNIQUE INDEX bill_payments_one_active_per_bill ON bill_payments(bill_id) WHERE reversed_at IS NULL;
COMMIT;

-- ROLLBACK/RECOVERY: prefer a forward fix. Before Phase 3 data exists, remove in reverse order:
-- DROP TABLE bill_payments, bills, debt_repayments, debts, goal_contributions, goals;
-- ALTER TABLE transactions DROP CONSTRAINT transactions_source_type_check, DROP CONSTRAINT transactions_source_pair_check,
--   DROP CONSTRAINT transactions_household_id_id_key;
-- Once used, preserve history and restore an isolated reviewed backup instead of dropping finance data.
