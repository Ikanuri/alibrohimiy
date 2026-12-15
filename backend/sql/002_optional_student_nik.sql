ALTER TABLE students
  ADD COLUMN IF NOT EXISTS nik varchar(16)
  CHECK (nik IS NULL OR nik ~ '^[0-9]{16}$');

CREATE UNIQUE INDEX IF NOT EXISTS students_nik_unique_idx
  ON students(nik)
  WHERE nik IS NOT NULL;
