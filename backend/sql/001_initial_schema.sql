CREATE TABLE app_users (
  id CHAR(36) PRIMARY KEY,
  email VARCHAR(254) NOT NULL UNIQUE,
  display_name VARCHAR(120) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('superadmin', 'secretary', 'education', 'finance', 'alumni') NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  failed_login_attempts INT NOT NULL DEFAULT 0 CHECK (failed_login_attempts >= 0),
  locked_until DATETIME(3) NULL,
  password_changed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE user_sessions (
  token_hash CHAR(64) PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  csrf_token CHAR(64) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_seen_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_user_sessions_user FOREIGN KEY (user_id) REFERENCES app_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX user_sessions_user_id_idx ON user_sessions(user_id);
CREATE INDEX user_sessions_expires_at_idx ON user_sessions(expires_at);

CREATE TABLE nis_sequences (
  entry_hijri_year CHAR(4) NOT NULL,
  gender ENUM('male', 'female') NOT NULL,
  next_ordinal INT NOT NULL DEFAULT 0 CHECK (next_ordinal >= 0),
  PRIMARY KEY (entry_hijri_year, gender)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE students (
  id CHAR(36) PRIMARY KEY,
  nis VARCHAR(14) NOT NULL UNIQUE,
  status ENUM('santri', 'alumni') NOT NULL DEFAULT 'santri',
  family_card_status ENUM('pending', 'verified', 'needs_correction') NOT NULL DEFAULT 'pending',
  family_card_verified_at DATETIME(3) NULL,
  family_card_verified_by CHAR(36) NULL,
  family_card_note TEXT NULL,
  nik VARCHAR(16) NULL UNIQUE,
  gender ENUM('male', 'female') NOT NULL,
  name VARCHAR(120) NOT NULL,
  entry_gregorian DATE NOT NULL,
  entry_hijri CHAR(10) NOT NULL,
  birth_place VARCHAR(120) NULL,
  birth_date DATE NULL,
  province_code VARCHAR(20) NULL,
  province VARCHAR(120) NULL,
  regency_code VARCHAR(20) NULL,
  regency VARCHAR(120) NULL,
  district_code VARCHAR(20) NULL,
  district VARCHAR(120) NULL,
  village_code VARCHAR(20) NULL,
  village VARCHAR(120) NULL,
  hamlet VARCHAR(120) NULL,
  father_name VARCHAR(120) NULL,
  mother_name VARCHAR(120) NULL,
  parent_contact VARCHAR(40) NULL,
  class_level VARCHAR(80) NULL,
  class_section VARCHAR(80) NULL,
  room VARCHAR(120) NULL,
  departure_date DATE NULL,
  alumni_contact VARCHAR(40) NULL,
  is_deceased TINYINT(1) NOT NULL DEFAULT 0,
  created_by CHAR(36) NULL,
  updated_by CHAR(36) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_students_fc_verified_by FOREIGN KEY (family_card_verified_by) REFERENCES app_users(id) ON DELETE SET NULL,
  CONSTRAINT fk_students_created_by FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE SET NULL,
  CONSTRAINT fk_students_updated_by FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX students_status_class_idx ON students(status, class_level, class_section);
CREATE INDEX students_room_idx ON students(room);
CREATE INDEX students_name_idx ON students(name);

CREATE TABLE nis_history (
  id CHAR(36) PRIMARY KEY,
  student_id CHAR(36) NOT NULL,
  nis VARCHAR(14) NOT NULL UNIQUE,
  gender ENUM('male', 'female') NOT NULL,
  reason TEXT NOT NULL,
  changed_by CHAR(36) NULL,
  changed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_nis_history_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_nis_history_changed_by FOREIGN KEY (changed_by) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE student_status_history (
  id CHAR(36) PRIMARY KEY,
  student_id CHAR(36) NOT NULL,
  old_status ENUM('santri', 'alumni') NOT NULL,
  new_status ENUM('santri', 'alumni') NOT NULL,
  reason TEXT NULL,
  changed_by CHAR(36) NULL,
  changed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_status_history_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_status_history_changed_by FOREIGN KEY (changed_by) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE student_placement_history (
  id CHAR(36) PRIMARY KEY,
  student_id CHAR(36) NOT NULL,
  old_class_level VARCHAR(80) NULL,
  old_class_section VARCHAR(80) NULL,
  old_room VARCHAR(120) NULL,
  new_class_level VARCHAR(80) NULL,
  new_class_section VARCHAR(80) NULL,
  new_room VARCHAR(120) NULL,
  changed_by CHAR(36) NULL,
  changed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_placement_history_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_placement_history_changed_by FOREIGN KEY (changed_by) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE student_residences (
  id CHAR(36) PRIMARY KEY,
  student_id CHAR(36) NOT NULL,
  province_code VARCHAR(20) NULL,
  province VARCHAR(120) NULL,
  regency_code VARCHAR(20) NULL,
  regency VARCHAR(120) NULL,
  district_code VARCHAR(20) NULL,
  district VARCHAR(120) NULL,
  village_code VARCHAR(20) NULL,
  village VARCHAR(120) NULL,
  hamlet VARCHAR(120) NULL,
  valid_from DATE NOT NULL,
  valid_until DATE NULL,
  recorded_by CHAR(36) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_residences_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_residences_recorded_by FOREIGN KEY (recorded_by) REFERENCES app_users(id) ON DELETE SET NULL,
  CHECK (valid_until IS NULL OR valid_until >= valid_from)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX student_residences_student_date_idx ON student_residences(student_id, valid_from);

CREATE TABLE class_groups (
  id CHAR(36) PRIMARY KEY,
  academic_year CHAR(9) NOT NULL,
  class_level VARCHAR(80) NOT NULL,
  class_section VARCHAR(80) NOT NULL DEFAULT '',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by CHAR(36) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY class_groups_year_level_section_key (academic_year, class_level, class_section),
  CONSTRAINT fk_class_groups_created_by FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE class_levels (
  id CHAR(36) PRIMARY KEY,
  gender ENUM('male', 'female') NOT NULL,
  name VARCHAR(80) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by CHAR(36) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY class_levels_gender_name_key (gender, name),
  CONSTRAINT fk_class_levels_created_by FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX class_levels_gender_order_idx ON class_levels(gender, sort_order, name);

CREATE TABLE rooms (
  id CHAR(36) PRIMARY KEY,
  gender ENUM('male', 'female') NOT NULL,
  name VARCHAR(120) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by CHAR(36) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY rooms_gender_name_key (gender, name),
  CONSTRAINT fk_rooms_created_by FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE fan_weights (
  id CHAR(36) PRIMARY KEY,
  academic_year CHAR(9) NOT NULL,
  class_level VARCHAR(80) NULL,
  class_level_key VARCHAR(80) GENERATED ALWAYS AS (COALESCE(class_level, '')) STORED,
  core_percent SMALLINT NOT NULL CHECK (core_percent BETWEEN 0 AND 100),
  non_core_percent SMALLINT NOT NULL CHECK (non_core_percent BETWEEN 0 AND 100),
  updated_by CHAR(36) NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY fan_weights_scope_idx (academic_year, class_level_key),
  CONSTRAINT fk_fan_weights_updated_by FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE SET NULL,
  CHECK (core_percent + non_core_percent = 100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE exams (
  id CHAR(36) PRIMARY KEY,
  academic_year CHAR(9) NOT NULL,
  semester TINYINT NOT NULL CHECK (semester IN (1, 2)),
  class_level VARCHAR(80) NOT NULL,
  class_section VARCHAR(80) NOT NULL DEFAULT '',
  subject_name VARCHAR(120) NOT NULL,
  category ENUM('pokok', 'non-pokok') NOT NULL,
  name VARCHAR(210) NOT NULL,
  exam_type VARCHAR(80) NOT NULL,
  exam_date DATE NOT NULL,
  is_scheduled TINYINT(1) NOT NULL DEFAULT 1,
  created_by CHAR(36) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_exams_created_by FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX exams_gradebook_idx ON exams(academic_year, semester, class_level, class_section, exam_date);

CREATE TABLE exam_participants (
  exam_id CHAR(36) NOT NULL,
  student_id CHAR(36) NOT NULL,
  student_nis_snapshot VARCHAR(14) NOT NULL,
  student_name_snapshot VARCHAR(120) NOT NULL,
  class_level_snapshot VARCHAR(80) NOT NULL,
  class_section_snapshot VARCHAR(80) NOT NULL DEFAULT '',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (exam_id, student_id),
  CONSTRAINT fk_exam_participants_exam FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE CASCADE,
  CONSTRAINT fk_exam_participants_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX exam_participants_student_idx ON exam_participants(student_id);

CREATE TABLE exam_scores (
  id CHAR(36) PRIMARY KEY,
  exam_id CHAR(36) NOT NULL,
  student_id CHAR(36) NOT NULL,
  score DECIMAL(5,2) NOT NULL CHECK (score >= 0 AND score <= 100),
  student_nis_snapshot VARCHAR(14) NOT NULL,
  student_name_snapshot VARCHAR(120) NOT NULL,
  class_level_snapshot VARCHAR(80) NOT NULL,
  class_section_snapshot VARCHAR(80) NOT NULL DEFAULT '',
  updated_by CHAR(36) NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY exam_scores_exam_student_key (exam_id, student_id),
  CONSTRAINT fk_exam_scores_exam FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE RESTRICT,
  CONSTRAINT fk_exam_scores_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_exam_scores_updated_by FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX exam_scores_student_idx ON exam_scores(student_id);

CREATE TABLE student_promotions (
  id CHAR(36) PRIMARY KEY,
  student_id CHAR(36) NOT NULL,
  academic_year CHAR(9) NOT NULL,
  semester TINYINT NOT NULL CHECK (semester IN (1, 2)),
  from_class VARCHAR(80) NOT NULL,
  from_section VARCHAR(80) NOT NULL DEFAULT '',
  to_class VARCHAR(80) NOT NULL,
  to_section VARCHAR(80) NOT NULL DEFAULT '',
  promoted_by CHAR(36) NULL,
  promoted_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY student_promotions_student_period_key (student_id, academic_year, semester),
  CONSTRAINT fk_promotions_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_promotions_by FOREIGN KEY (promoted_by) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX student_promotions_period_from_idx ON student_promotions(academic_year, semester, from_class, from_section);
CREATE INDEX student_promotions_period_to_idx ON student_promotions(academic_year, semester, to_class, to_section);

CREATE TABLE teacher_comments (
  id CHAR(36) PRIMARY KEY,
  student_id CHAR(36) NOT NULL,
  author_id CHAR(36) NULL,
  comment_date DATE NOT NULL,
  body TEXT NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_comments_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_comments_author FOREIGN KEY (author_id) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX teacher_comments_student_date_idx ON teacher_comments(student_id, comment_date);

CREATE TABLE finance_policies (
  academic_year CHAR(9) PRIMARY KEY,
  academic_start DATE NOT NULL,
  academic_end DATE NOT NULL,
  sibling_discount_percent SMALLINT NOT NULL DEFAULT 50 CHECK (sibling_discount_percent BETWEEN 0 AND 100),
  updated_by CHAR(36) NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_finance_policies_updated_by FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE SET NULL,
  CHECK (academic_end >= academic_start)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE fee_types (
  id CHAR(36) PRIMARY KEY,
  academic_year CHAR(9) NOT NULL,
  class_level VARCHAR(80) NULL,
  name VARCHAR(120) NOT NULL,
  amount DECIMAL(12,0) NOT NULL CHECK (amount >= 0),
  due_date DATE NULL,
  note TEXT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  sibling_discount_eligible TINYINT(1) NOT NULL DEFAULT 1,
  sibling_discount_percent SMALLINT NOT NULL DEFAULT 50 CHECK (sibling_discount_percent BETWEEN 0 AND 100),
  created_by CHAR(36) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_fee_types_created_by FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE student_families (
  id CHAR(36) PRIMARY KEY,
  family_name VARCHAR(120) NOT NULL,
  verified_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  verified_by CHAR(36) NULL,
  created_by CHAR(36) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_families_verified_by FOREIGN KEY (verified_by) REFERENCES app_users(id) ON DELETE SET NULL,
  CONSTRAINT fk_families_created_by FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE student_family_members (
  family_id CHAR(36) NOT NULL,
  student_id CHAR(36) NOT NULL UNIQUE,
  linked_by CHAR(36) NULL,
  linked_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (family_id, student_id),
  CONSTRAINT fk_family_members_family FOREIGN KEY (family_id) REFERENCES student_families(id) ON DELETE RESTRICT,
  CONSTRAINT fk_family_members_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_family_members_linked_by FOREIGN KEY (linked_by) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX student_family_members_family_idx ON student_family_members(family_id, linked_at);

CREATE TABLE student_charges (
  id CHAR(36) PRIMARY KEY,
  fee_type_id CHAR(36) NOT NULL,
  student_id CHAR(36) NOT NULL,
  base_amount DECIMAL(12,0) NOT NULL DEFAULT 0 CHECK (base_amount >= 0),
  amount_due DECIMAL(12,0) NOT NULL CHECK (amount_due >= 0),
  amount_waived DECIMAL(12,0) NOT NULL DEFAULT 0 CHECK (amount_waived >= 0),
  sibling_discount_percent SMALLINT NOT NULL DEFAULT 0 CHECK (sibling_discount_percent BETWEEN 0 AND 100),
  manual_override TINYINT(1) NOT NULL DEFAULT 0,
  adjustment_reason TEXT NULL,
  due_date DATE NULL,
  note TEXT NULL,
  created_by CHAR(36) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY student_charges_fee_student_key (fee_type_id, student_id),
  CONSTRAINT fk_charges_fee_type FOREIGN KEY (fee_type_id) REFERENCES fee_types(id) ON DELETE RESTRICT,
  CONSTRAINT fk_charges_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_charges_created_by FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE SET NULL,
  CHECK (amount_waived <= amount_due)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE payments (
  id CHAR(36) PRIMARY KEY,
  charge_id CHAR(36) NOT NULL,
  receipt_number VARCHAR(64) NOT NULL UNIQUE,
  amount DECIMAL(12,0) NOT NULL CHECK (amount > 0),
  paid_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  note TEXT NULL,
  recorded_by CHAR(36) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_payments_charge FOREIGN KEY (charge_id) REFERENCES student_charges(id) ON DELETE RESTRICT,
  CONSTRAINT fk_payments_recorded_by FOREIGN KEY (recorded_by) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX payments_charge_idx ON payments(charge_id, paid_at);

CREATE TABLE student_security (
  student_id CHAR(36) PRIMARY KEY,
  pin_hash VARCHAR(255) NULL,
  pin_activation_hash CHAR(64) NULL,
  pin_activation_expires_at DATETIME(3) NULL,
  failed_pin_attempts INT NOT NULL DEFAULT 0 CHECK (failed_pin_attempts >= 0),
  pin_locked_until DATETIME(3) NULL,
  pin_changed_at DATETIME(3) NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_student_security_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  CHECK (
    (pin_activation_hash IS NULL AND pin_activation_expires_at IS NULL)
    OR (pin_activation_hash IS NOT NULL AND pin_activation_expires_at IS NOT NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE savings_transactions (
  id CHAR(36) PRIMARY KEY,
  student_id CHAR(36) NOT NULL,
  transaction_type ENUM('deposit', 'withdrawal', 'cooperative_purchase', 'adjustment_credit', 'adjustment_debit') NOT NULL,
  amount DECIMAL(12,0) NOT NULL CHECK (amount > 0),
  description TEXT NOT NULL,
  receipt_number VARCHAR(64) NULL UNIQUE,
  recorded_by CHAR(36) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_savings_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_savings_recorded_by FOREIGN KEY (recorded_by) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX savings_transactions_student_date_idx ON savings_transactions(student_id, created_at);

CREATE TABLE audit_log (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  actor_id CHAR(36) NULL,
  action VARCHAR(64) NOT NULL,
  entity_type VARCHAR(64) NOT NULL,
  entity_id VARCHAR(64) NULL,
  metadata JSON NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_audit_actor FOREIGN KEY (actor_id) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX audit_log_created_at_idx ON audit_log(created_at);
CREATE INDEX audit_log_actor_idx ON audit_log(actor_id, created_at);

CREATE TABLE rate_limits (
  rate_key VARCHAR(128) PRIMARY KEY,
  hits INT NOT NULL DEFAULT 0,
  reset_at DATETIME(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
