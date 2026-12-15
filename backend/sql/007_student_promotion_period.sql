CREATE TABLE student_promotions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  academic_year char(9) NOT NULL CHECK (academic_year ~ '^[0-9]{4}-[0-9]{4}$'),
  semester smallint NOT NULL CHECK (semester IN (1, 2)),
  from_class text NOT NULL,
  from_section text NOT NULL DEFAULT '',
  to_class text NOT NULL,
  to_section text NOT NULL DEFAULT '',
  promoted_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  promoted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (student_id, academic_year, semester)
);

CREATE INDEX student_promotions_period_from_idx
  ON student_promotions(academic_year, semester, from_class, from_section);
CREATE INDEX student_promotions_period_to_idx
  ON student_promotions(academic_year, semester, to_class, to_section);
