CREATE TABLE finance_policies (
  academic_year char(9) PRIMARY KEY CHECK (academic_year ~ '^[0-9]{4}-[0-9]{4}$'),
  academic_start date NOT NULL,
  academic_end date NOT NULL,
  sibling_discount_percent smallint NOT NULL DEFAULT 50
    CHECK (sibling_discount_percent BETWEEN 0 AND 100),
  updated_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (academic_end >= academic_start)
);

ALTER TABLE fee_types
  ADD COLUMN sibling_discount_eligible boolean NOT NULL DEFAULT true;

ALTER TABLE student_charges
  ADD COLUMN base_amount numeric(12,0);

UPDATE student_charges SET base_amount = amount_due;

ALTER TABLE student_charges
  ALTER COLUMN base_amount SET DEFAULT 0,
  ALTER COLUMN base_amount SET NOT NULL,
  ADD COLUMN sibling_discount_percent smallint NOT NULL DEFAULT 0
    CHECK (sibling_discount_percent BETWEEN 0 AND 100),
  ADD COLUMN manual_override boolean NOT NULL DEFAULT false,
  ADD COLUMN adjustment_reason text;

CREATE TABLE student_families (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_name text NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT now(),
  verified_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE student_family_members (
  family_id uuid NOT NULL REFERENCES student_families(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL UNIQUE REFERENCES students(id) ON DELETE RESTRICT,
  linked_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  linked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (family_id, student_id)
);

CREATE INDEX student_family_members_family_idx
  ON student_family_members(family_id, linked_at);

CREATE TABLE student_security (
  student_id uuid PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
  pin_hash text,
  pin_activation_hash char(64),
  pin_activation_expires_at timestamptz,
  failed_pin_attempts integer NOT NULL DEFAULT 0 CHECK (failed_pin_attempts >= 0),
  pin_locked_until timestamptz,
  pin_changed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (pin_activation_hash IS NULL AND pin_activation_expires_at IS NULL)
    OR (pin_activation_hash IS NOT NULL AND pin_activation_expires_at IS NOT NULL)
  )
);

CREATE TYPE savings_transaction_type AS ENUM (
  'deposit',
  'withdrawal',
  'cooperative_purchase',
  'adjustment_credit',
  'adjustment_debit'
);

CREATE TABLE savings_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  transaction_type savings_transaction_type NOT NULL,
  amount numeric(12,0) NOT NULL CHECK (amount > 0),
  description text NOT NULL,
  receipt_number text UNIQUE,
  recorded_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX savings_transactions_student_date_idx
  ON savings_transactions(student_id, created_at DESC);
