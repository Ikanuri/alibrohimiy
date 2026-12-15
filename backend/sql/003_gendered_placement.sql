ALTER TABLE rooms
  ADD COLUMN gender student_gender;

ALTER TABLE rooms
  DROP CONSTRAINT rooms_academic_year_name_key;

ALTER TABLE rooms
  ADD CONSTRAINT rooms_academic_year_gender_name_key UNIQUE (academic_year, gender, name);

CREATE TABLE class_levels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  academic_year char(9) NOT NULL CHECK (academic_year ~ '^[0-9]{4}-[0-9]{4}$'),
  gender student_gender NOT NULL,
  name text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (academic_year, gender, name)
);

CREATE INDEX class_levels_year_gender_idx ON class_levels(academic_year, gender, sort_order, name);

-- Carry forward the existing class-level vocabulary for both boarding groups.
INSERT INTO class_levels (academic_year, gender, name, sort_order)
SELECT years.academic_year, genders.gender, levels.class_level,
       row_number() OVER (PARTITION BY years.academic_year, genders.gender ORDER BY
         CASE levels.class_level WHEN 'Isti''dad' THEN 1 WHEN 'Shorof' THEN 2 WHEN 'Emrithi' THEN 3
           WHEN 'Alfiyah 1' THEN 4 WHEN 'Alfiyah 2' THEN 5 WHEN 'Alfiyah 3' THEN 6
           WHEN 'Alfiyah 4' THEN 7 WHEN 'Ulya' THEN 8 ELSE 100 END, levels.class_level)::int
FROM (SELECT DISTINCT academic_year FROM class_groups) years
CROSS JOIN (VALUES ('male'::student_gender), ('female'::student_gender)) genders(gender)
CROSS JOIN (SELECT DISTINCT class_level FROM class_groups WHERE class_level <> '') levels
ON CONFLICT (academic_year, gender, name) DO NOTHING;

-- Ensure levels already assigned to students remain selectable even if no
-- class_groups row was created for their level yet.
INSERT INTO class_levels (academic_year, gender, name, sort_order)
SELECT years.academic_year, genders.gender, levels.class_level,
       row_number() OVER (PARTITION BY years.academic_year, genders.gender ORDER BY
         CASE levels.class_level WHEN 'Isti''dad' THEN 1 WHEN 'Shorof' THEN 2 WHEN 'Emrithi' THEN 3
           WHEN 'Alfiyah 1' THEN 4 WHEN 'Alfiyah 2' THEN 5 WHEN 'Alfiyah 3' THEN 6
           WHEN 'Alfiyah 4' THEN 7 WHEN 'Ulya' THEN 8 ELSE 100 END, levels.class_level)::int
FROM (SELECT DISTINCT academic_year FROM class_groups) years
CROSS JOIN (VALUES ('male'::student_gender), ('female'::student_gender)) genders(gender)
CROSS JOIN (SELECT DISTINCT class_level FROM students WHERE class_level <> '') levels
ON CONFLICT (academic_year, gender, name) DO NOTHING;
