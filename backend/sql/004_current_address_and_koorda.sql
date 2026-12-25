-- Alamat sekarang terpisah dari alamat asal.
ALTER TABLE students
  ADD COLUMN current_province_code VARCHAR(20) NULL,
  ADD COLUMN current_province VARCHAR(120) NULL,
  ADD COLUMN current_regency_code VARCHAR(20) NULL,
  ADD COLUMN current_regency VARCHAR(120) NULL,
  ADD COLUMN current_district_code VARCHAR(20) NULL,
  ADD COLUMN current_district VARCHAR(120) NULL,
  ADD COLUMN current_village_code VARCHAR(20) NULL,
  ADD COLUMN current_village VARCHAR(120) NULL,
  ADD COLUMN current_address VARCHAR(250) NULL,
  ADD COLUMN departure_is_estimate TINYINT(1) NOT NULL DEFAULT 0;

CREATE TABLE koorda (
  id CHAR(36) PRIMARY KEY,
  name VARCHAR(120) NOT NULL UNIQUE,
  created_by CHAR(36) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_koorda_created_by FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- region_key memakai nama wilayah, bukan kode, karena data hasil impor Excel tidak punya kode.
-- Contoh: "sumenep", "sumenep/pragaan", "sumenep/pragaan/rombasan".
CREATE TABLE koorda_regions (
  region_key VARCHAR(380) PRIMARY KEY,
  koorda_id CHAR(36) NOT NULL,
  regency VARCHAR(120) NOT NULL,
  district VARCHAR(120) NULL,
  village VARCHAR(120) NULL,
  CONSTRAINT fk_koorda_regions_koorda FOREIGN KEY (koorda_id) REFERENCES koorda(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Hanya untuk alumni yang dipindah manual; selebihnya dihitung dari wilayah.
CREATE TABLE koorda_members (
  student_id CHAR(36) PRIMARY KEY,
  koorda_id CHAR(36) NOT NULL,
  CONSTRAINT fk_koorda_members_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_koorda_members_koorda FOREIGN KEY (koorda_id) REFERENCES koorda(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
