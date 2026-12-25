-- Nilai lama/baru setiap perubahan, agar super admin dapat membatalkannya.
ALTER TABLE audit_log
  ADD COLUMN changes LONGTEXT NULL,
  ADD COLUMN batch_id CHAR(36) NULL,
  ADD COLUMN reverted_by BIGINT NULL;

CREATE INDEX audit_log_batch_idx ON audit_log(batch_id);
CREATE INDEX audit_log_entity_idx ON audit_log(entity_type, entity_id);

-- "Hapus santri" menjadi arsip: tagihan, pembayaran, tabungan, nilai, dan NIS tetap tersimpan.
ALTER TABLE students
  ADD COLUMN archived_at DATETIME(3) NULL,
  ADD COLUMN archived_by CHAR(36) NULL,
  ADD CONSTRAINT fk_students_archived_by FOREIGN KEY (archived_by) REFERENCES app_users(id) ON DELETE SET NULL;

CREATE INDEX students_archived_idx ON students(archived_at);

-- Pembayaran dibatalkan dengan tanda, tidak pernah dihapus.
ALTER TABLE payments
  ADD COLUMN voided_at DATETIME(3) NULL,
  ADD COLUMN voided_by CHAR(36) NULL,
  ADD CONSTRAINT fk_payments_voided_by FOREIGN KEY (voided_by) REFERENCES app_users(id) ON DELETE SET NULL;

-- Tandai catatan lama yang sudah pernah dibatalkan.
UPDATE audit_log original
JOIN audit_log reversal ON reversal.action = 'revert'
  AND CAST(JSON_UNQUOTE(JSON_EXTRACT(reversal.metadata, '$.revertsEventId')) AS UNSIGNED) = original.id
SET original.reverted_by = reversal.id;
