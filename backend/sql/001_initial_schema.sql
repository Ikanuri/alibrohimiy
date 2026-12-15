CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE admin_role AS ENUM ('superadmin', 'secretary', 'education', 'finance', 'alumni');
CREATE TYPE student_status AS ENUM ('santri', 'alumni');
CREATE TYPE student_gender AS ENUM ('male', 'female');
CREATE TYPE fan_category AS ENUM ('pokok', 'non-pokok');
CREATE TYPE family_card_status AS ENUM ('pending', 'verified', 'needs_correction');

CREATE TABLE app_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  display_name text NOT NULL,
  password_hash text NOT NULL,
  role admin_role NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  failed_login_attempts integer NOT NULL DEFAULT 0 CHECK (failed_login_attempts >= 0),
  locked_until timestamptz,
  password_changed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_sessions (
  token_hash char(64) PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  csrf_token char(64) NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX user_sessions_user_id_idx ON user_sessions(user_id);
CREATE INDEX user_sessions_expires_at_idx ON user_sessions(expires_at);

CREATE TABLE nis_sequences (
  entry_hijri_year char(4) NOT NULL CHECK (entry_hijri_year ~ '^[0-9]{4}$'),
  gender student_gender NOT NULL,
  next_ordinal integer NOT NULL DEFAULT 0 CHECK (next_ordinal >= 0),
  PRIMARY KEY (entry_hijri_year, gender)
);

CREATE TABLE students (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nis varchar(14) NOT NULL UNIQUE,
  status student_status NOT NULL DEFAULT 'santri',
  family_card_status family_card_status NOT NULL DEFAULT 'pending',
  family_card_verified_at timestamptz,
  family_card_verified_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  family_card_note text,
  nik varchar(16) CHECK (nik IS NULL OR nik ~ '^[0-9]{16}$'),
  gender student_gender NOT NULL,
  name text NOT NULL,
  entry_gregorian date NOT NULL,
  entry_hijri char(10) NOT NULL CHECK (entry_hijri ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  birth_place text,
  birth_date date,
  province_code text,
  province text,
  regency_code text,
  regency text,
  district_code text,
  district text,
  village_code text,
  village text,
  hamlet text,
  father_name text,
  mother_name text,
  parent_contact text,
  class_level text,
  class_section text,
  room text,
  departure_date date,
  alumni_contact text,
  is_deceased boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX students_status_class_idx ON students(status, class_level, class_section);
CREATE INDEX students_room_idx ON students(room);
CREATE INDEX students_name_idx ON students(lower(name));
CREATE UNIQUE INDEX students_nik_unique_idx ON students(nik) WHERE nik IS NOT NULL;

CREATE TABLE nis_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  nis varchar(14) NOT NULL UNIQUE,
  gender student_gender NOT NULL,
  reason text NOT NULL,
  changed_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE student_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  old_status student_status NOT NULL,
  new_status student_status NOT NULL,
  reason text,
  changed_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE student_placement_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  old_class_level text,
  old_class_section text,
  old_room text,
  new_class_level text,
  new_class_section text,
  new_room text,
  changed_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE student_residences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  province_code text,
  province text,
  regency_code text,
  regency text,
  district_code text,
  district text,
  village_code text,
  village text,
  hamlet text,
  valid_from date NOT NULL DEFAULT current_date,
  valid_until date,
  recorded_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_until IS NULL OR valid_until >= valid_from)
);

CREATE INDEX student_residences_student_date_idx ON student_residences(student_id, valid_from DESC);

CREATE TABLE class_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  academic_year char(9) NOT NULL CHECK (academic_year ~ '^[0-9]{4}-[0-9]{4}$'),
  class_level text NOT NULL,
  class_section text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (academic_year, class_level, class_section)
);

CREATE TABLE rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  academic_year char(9) NOT NULL CHECK (academic_year ~ '^[0-9]{4}-[0-9]{4}$'),
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (academic_year, name)
);

CREATE TABLE fan_weights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  academic_year char(9) NOT NULL CHECK (academic_year ~ '^[0-9]{4}-[0-9]{4}$'),
  class_level text,
  core_percent smallint NOT NULL CHECK (core_percent BETWEEN 0 AND 100),
  non_core_percent smallint NOT NULL CHECK (non_core_percent BETWEEN 0 AND 100),
  updated_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (core_percent + non_core_percent = 100)
);

CREATE UNIQUE INDEX fan_weights_scope_idx
  ON fan_weights(academic_year, COALESCE(class_level, ''));

CREATE TABLE exams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  academic_year char(9) NOT NULL CHECK (academic_year ~ '^[0-9]{4}-[0-9]{4}$'),
  semester smallint NOT NULL CHECK (semester IN (1, 2)),
  class_level text NOT NULL,
  class_section text NOT NULL DEFAULT '',
  subject_name text NOT NULL,
  category fan_category NOT NULL,
  name text NOT NULL,
  exam_type text NOT NULL,
  exam_date date NOT NULL,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX exams_gradebook_idx
  ON exams(academic_year, semester, class_level, class_section, exam_date);

CREATE TABLE exam_scores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id uuid NOT NULL REFERENCES exams(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  score numeric(5,2) NOT NULL CHECK (score >= 0 AND score <= 100),
  updated_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (exam_id, student_id)
);

CREATE INDEX exam_scores_student_idx ON exam_scores(student_id);

CREATE TABLE teacher_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  author_id uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  comment_date date NOT NULL,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX teacher_comments_student_date_idx
  ON teacher_comments(student_id, comment_date DESC);

CREATE TABLE fee_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  academic_year char(9) NOT NULL CHECK (academic_year ~ '^[0-9]{4}-[0-9]{4}$'),
  class_level text,
  name text NOT NULL,
  amount numeric(12,0) NOT NULL CHECK (amount >= 0),
  due_date date,
  note text,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE student_charges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fee_type_id uuid NOT NULL REFERENCES fee_types(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  amount_due numeric(12,0) NOT NULL CHECK (amount_due >= 0),
  amount_waived numeric(12,0) NOT NULL DEFAULT 0 CHECK (amount_waived >= 0),
  due_date date,
  note text,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (amount_waived <= amount_due),
  UNIQUE (fee_type_id, student_id)
);

CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  charge_id uuid NOT NULL REFERENCES student_charges(id) ON DELETE RESTRICT,
  receipt_number text NOT NULL UNIQUE,
  amount numeric(12,0) NOT NULL CHECK (amount > 0),
  paid_at timestamptz NOT NULL DEFAULT now(),
  note text,
  recorded_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX payments_charge_idx ON payments(charge_id, paid_at DESC);

CREATE TABLE audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX audit_log_created_at_idx ON audit_log(created_at DESC);
CREATE INDEX audit_log_actor_idx ON audit_log(actor_id, created_at DESC);
