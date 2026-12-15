ALTER TABLE teacher_comments
  ALTER COLUMN author_id DROP NOT NULL;

ALTER TABLE teacher_comments
  DROP CONSTRAINT teacher_comments_author_id_fkey,
  ADD CONSTRAINT teacher_comments_author_id_fkey
    FOREIGN KEY (author_id) REFERENCES app_users(id) ON DELETE SET NULL;
