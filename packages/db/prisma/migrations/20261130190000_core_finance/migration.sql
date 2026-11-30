CREATE TYPE "CategoryType" AS ENUM ('income', 'expense');

CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES households(id),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  name_key text NOT NULL CHECK (name_key = lower(regexp_replace(trim(name), '\s+', ' ', 'g'))),
  type "CategoryType" NOT NULL,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT categories_household_id_type_name_key_key UNIQUE (household_id,type,name_key),
  CONSTRAINT categories_household_id_id_type_key UNIQUE (household_id,id,type)
);

CREATE TABLE transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES households(id),
  category_id uuid NOT NULL,
  type "CategoryType" NOT NULL,
  created_by_user_id uuid NOT NULL REFERENCES users(id),
  updated_by_user_id uuid REFERENCES users(id),
  date date NOT NULL,
  description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200),
  method text NOT NULL CHECK (method IN ('M-Pesa','Bank','Cash','Card','Other')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  source_type text,
  source_id uuid,
  deleted_at timestamptz,
  deleted_by_user_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT transactions_household_id_category_id_type_fkey FOREIGN KEY (household_id,category_id,type) REFERENCES categories(household_id,id,type)
);
COMMENT ON COLUMN transactions.source_type IS 'Reserved for Phase 3 linked records; never populated in Phase 2';
COMMENT ON COLUMN transactions.source_id IS 'Reserved for Phase 3 linked records; never populated in Phase 2';
CREATE INDEX transactions_household_id_date_id_idx ON transactions(household_id,date DESC,id) WHERE deleted_at IS NULL;
CREATE INDEX transactions_household_id_category_id_date_idx ON transactions(household_id,category_id,date) WHERE deleted_at IS NULL;
CREATE INDEX transactions_household_id_type_date_idx ON transactions(household_id,type,date) WHERE deleted_at IS NULL;

CREATE TABLE budgets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES households(id),
  category_id uuid NOT NULL,
  category_type "CategoryType" NOT NULL DEFAULT 'expense' CHECK (category_type = 'expense'),
  period_month date NOT NULL CHECK (extract(day from period_month) = 1),
  allocated numeric(14,2) NOT NULL CHECK (allocated >= 0),
  created_by_user_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT budgets_household_id_category_id_period_month_key UNIQUE (household_id,category_id,period_month),
  CONSTRAINT budgets_household_id_category_id_category_type_fkey FOREIGN KEY (household_id,category_id,category_type) REFERENCES categories(household_id,id,type)
);
CREATE INDEX budgets_household_id_period_month_idx ON budgets(household_id,period_month);

CREATE TABLE idempotency_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES households(id),
  user_id uuid NOT NULL REFERENCES users(id),
  key text NOT NULL,
  operation text NOT NULL,
  request_fingerprint text NOT NULL,
  resource_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CONSTRAINT idempotency_keys_household_id_user_id_operation_key_key UNIQUE (household_id,user_id,operation,key)
);
CREATE INDEX idempotency_keys_expires_at_idx ON idempotency_keys(expires_at);

INSERT INTO categories (household_id,name,name_key,type)
SELECT h.id, v.name, lower(regexp_replace(trim(v.name), '\s+', ' ', 'g')), v.type::"CategoryType"
FROM households h CROSS JOIN (VALUES
 ('Housing & rent','expense'),('Food & groceries','expense'),('Transport & fuel','expense'),
 ('Education','expense'),('Utilities','expense'),('Healthcare','expense'),('Communication','expense'),
 ('Family support','expense'),('Faith & community','expense'),('Personal care','expense'),
 ('Entertainment','expense'),('Insurance','expense'),('Debt repayment','expense'),
 ('Shopping','expense'),('Other expenses','expense'),('Salary & wages','income'),
 ('Freelance / consultancy','income'),('Business income','income'),('Rental income','income'),
 ('Investment returns','income'),('Gifts & support','income'),('Agricultural income','income'),
 ('Other income','income')
) AS v(name,type) ON CONFLICT (household_id,type,name_key) DO NOTHING;

-- ROLLBACK/RECOVERY: deploy forward fixes where possible. To undo before finance data exists:
-- DROP TABLE idempotency_keys; DROP TABLE budgets; DROP TABLE transactions;
-- DROP TABLE categories; DROP TYPE "CategoryType".
-- Once used, restore a reviewed PostgreSQL backup instead of dropping household finance data.
