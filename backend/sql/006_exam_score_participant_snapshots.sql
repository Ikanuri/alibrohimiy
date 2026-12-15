ALTER TABLE exam_scores
  ADD COLUMN student_nis_snapshot varchar(14),
  ADD COLUMN student_name_snapshot text,
  ADD COLUMN class_level_snapshot text,
  ADD COLUMN class_section_snapshot text NOT NULL DEFAULT '';

UPDATE exam_scores AS saved
SET student_nis_snapshot = student.nis,
    student_name_snapshot = student.name,
    class_level_snapshot = exam.class_level,
    class_section_snapshot = CASE
      WHEN exam.class_section <> '' THEN exam.class_section
      ELSE COALESCE(student.class_section, '')
    END
FROM students AS student, exams AS exam
WHERE exam.id = saved.exam_id
  AND student.id = saved.student_id
  AND (saved.student_nis_snapshot IS NULL OR saved.student_name_snapshot IS NULL);

ALTER TABLE exam_scores
  ALTER COLUMN student_nis_snapshot SET NOT NULL,
  ALTER COLUMN student_name_snapshot SET NOT NULL,
  ALTER COLUMN class_level_snapshot SET NOT NULL;

CREATE TABLE exam_participants (
  exam_id uuid NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  student_nis_snapshot varchar(14) NOT NULL,
  student_name_snapshot text NOT NULL,
  class_level_snapshot text NOT NULL,
  class_section_snapshot text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (exam_id, student_id)
);

INSERT INTO exam_participants(
  exam_id, student_id, student_nis_snapshot, student_name_snapshot,
  class_level_snapshot, class_section_snapshot
)
SELECT exam_id, student_id, student_nis_snapshot, student_name_snapshot,
       class_level_snapshot, class_section_snapshot
FROM exam_scores
ON CONFLICT (exam_id, student_id) DO NOTHING;

CREATE INDEX exam_participants_student_idx ON exam_participants(student_id);
