# Backend Pondok Pesantren Al-ibrohimiy (PHP & MySQL)

Backend ini memakai PHP 8.1+ dan MySQL 8.0+ (atau MariaDB 10.4+), serta menyajikan antarmuka dari folder induk. Login admin berlaku untuk semua modul. Data santri/alumni, pendidikan, dan keuangan dibaca dan disimpan melalui API; data lama di `localStorage` tidak diimpor otomatis. Cache daftar wilayah saja tetap disimpan lokal. Jangan masukkan data pribadi nyata sebelum seluruh alur dan pengamanan selesai diuji.

## Persiapan lokal (Laragon)

1. Pasang **Laragon** (PHP 8.1+ dan MySQL 8.0+ / MariaDB 10.4+), aktifkan ekstensi PHP `pdo_mysql`, `mbstring`, `zip`, `curl` (serta `intl` disarankan), lalu klik **Start All** di Laragon.
   Untuk impor Excel hingga 20 MB, pastikan konfigurasi PHP memuat `upload_max_filesize=25M`, `post_max_size=26M`, `max_execution_time=180`, `max_input_time=180`, dan `memory_limit=256M`. Konfigurasi `backend/public/.user.ini` menerapkannya pada PHP-FPM/CGI; untuk server PHP bawaan Laragon (`php -S`), ubah `php.ini` yang ditunjukkan oleh `php --ini` lalu mulai ulang server.
2. Buat database `alibrohimiy` (`utf8mb4_unicode_ci`), misalnya lewat Terminal Laragon:

   ```powershell
   mysql -u root -e "CREATE DATABASE IF NOT EXISTS alibrohimiy CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
   ```

3. Salin `.env.example` menjadi `.env`. Nilai bawaan `.env.example` sudah disesuaikan untuk Laragon (`DB_USER=root`, `DB_PASSWORD=` kosong). Jika MySQL Anda memakai user/kata sandi khusus, sesuaikan di `.env`. Jangan membagikan atau memasukkan `.env` ke Git.
4. Jalankan migrasi tabel:

   ```powershell
   php bin/migrate.php
   ```

5. Buat super admin pertama. Gunakan kata sandi unik dengan panjang minimal 16 karakter:

   ```powershell
   $env:BOOTSTRAP_ADMIN_EMAIL = "admin@example.org"
   $env:BOOTSTRAP_ADMIN_PASSWORD = "ganti-dengan-kata-sandi-kuat-anda"
   php bin/bootstrap-admin.php
   Remove-Item Env:BOOTSTRAP_ADMIN_EMAIL
   Remove-Item Env:BOOTSTRAP_ADMIN_PASSWORD
   ```

   Perintah ini hanya membuat super admin jika belum ada. Tidak ada akun atau kata sandi bawaan; kata sandi harus 16–72 byte UTF-8.

6. Jalankan server PHP dan cek `http://localhost:3000/health`:

   ```powershell
   php -S 0.0.0.0:3000 router.php
   ```

   Untuk penggunaan lewat Apache/Nginx bawaan Laragon atau produksi, arahkan `DocumentRoot` ke `backend/public` (atau gunakan PHP-FPM dengan `backend/public/index.php`), dan pastikan domain/IP tujuan dicantumkan di `APP_ORIGIN`.

Endpoint API memakai prefiks `/api`. Buka `http://localhost:3000/`, lalu masuk menggunakan akun admin yang sudah dibuat. Login melalui `POST /api/auth/login`; respons memberikan token CSRF yang harus disertakan sebagai header `X-CSRF-Token` pada permintaan perubahan data. Cookie sesi bersifat `HttpOnly`, `SameSite=Strict`, dan token sesi di-hash sebelum disimpan di database.

## Endpoint utama

| Modul | Endpoint |
| --- | --- |
| Sesi/admin | `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`, `POST /api/auth/change-password`, `/api/admin/users` |
| Santri/alumni | `GET/POST /api/students`, `GET/PUT /api/students/:id`, `PATCH /api/students/:id/family-card-verification`, `/api/students/import/template`, `/api/students/export`, `/api/students/import`, `/api/classes`, `/api/class-levels`, `/api/rooms` |
| Pendidikan | `/api/education/exams` (termasuk pembuatan batch), `/api/education/gradebook`, `/api/education/exams/:examId/scores/:studentId`, `/api/education/fan-weights`, `/api/education/comments`, `/api/education/promote-class`, `/api/education/promote-selected` |
| Keuangan | `/api/finance/policies/:academicYear`, `/api/finance/fees`, `/api/finance/fees/:feeId/charges`, `/api/finance/fees/:feeId/charges/all`, `/api/finance/families`, `/api/finance/charge-report`, `/api/finance/students/:studentId/charges`, `/api/finance/charges/:chargeId/payments`, `/api/finance/students/:studentId/savings`, `/api/finance/cooperative/purchases` |
| PIN koperasi | `/api/finance/students/:studentId/qr`, `/api/finance/students/:studentId/pin-activation`, `/api/student/pin/setup` |
| Koorda | `/api/koorda`, `/api/koorda/regions`, `/api/koorda/members`, `/api/koorda/export` |
| Kartu dan surat | `/api/card-templates`, `/api/letter-templates` (masing-masing dengan `/:id/image`), `/api/students/:id/photo` |
| Operasional | `GET /health`, `GET /api/admin/audit`, `POST /api/admin/audit/:id/revert`, `/api/admin/archived-students` |

Endpoint perubahan yang dikelola admin memerlukan sesi aktif dan token CSRF. Pengecualian adalah pengaturan PIN santri: endpoint publik hanya menerima NIS, kode aktivasi sekali pakai, dan PIN enam angka, serta dibatasi percobaannya. API membatasi hak akses admin berdasarkan peran di server, bukan pilihan peran pada UI.

## Peran

- `superadmin`: mengelola admin, data, pendidikan, keuangan, alumni, dan audit.
- `secretary`: mengelola pendaftaran, penempatan kelas/kamar, pemeriksaan data, dan status santri/alumni.
- `education`: mengelola ujian, bobot fan, nilai, serta komentar wali kelas; akses data pribadi santri dibatasi.
- `finance`: mengelola biaya, tagihan, potongan, dan pembayaran.
- `alumni`: hanya dapat membuat data berstatus alumni dan mengubah data alumni, bukan mendaftarkan santri aktif.

## Catatan data dan produksi

- NIS dibuat di server dalam transaksi database menggunakan advisory lock MySQL (`GET_LOCK`) + tabel `nis_sequences`, unik, dan mempertahankan urutan historis saat koreksi NIS.
- Riwayat ujian menyimpan peserta, NIS/nama, kelas/rombongan, dan nilai secara permanen per ujian. Perubahan status/penempatan santri tidak menghapus arsip.
- NIK berupa 16 digit dan opsional. Formulir menerima NIK kosong untuk santri/alumni lama; bila diisi, nilainya divalidasi dan dijaga unik.
- Tanggal masuk Hijriah disimpan sebagai teks `YYYY-MM-DD`; backend tidak mengonversi tanggal Hijriah/Masehi secara permanen untuk input manual. Verifikasi tetap perlu mengikuti kalender resmi pondok.
- Skema menyimpan riwayat status, penempatan, tempat tinggal, dan audit perubahan.
- `DELETE /api/students/:id` mengarsipkan, bukan menghapus. Foto dan gambar template disimpan di `storage/uploads` dan perlu ikut dibackup.
- Setiap perubahan status santri/alumni harus mencantumkan alasan.
- Pemeriksaan kecocokan data dengan kartu keluarga dicatat sebagai status dan catatan sekretariat; foto/nomor kartu keluarga tidak disimpan oleh backend ini.
- Perubahan template biaya tidak mengubah tagihan lama yang sudah dibuat; tagihan menyimpan nominal tersendiri agar riwayat pembayaran tetap konsisten.
- Tabungan hanya berubah melalui transaksi setoran atau penarikan; penarikan dan pembelian koperasi ditolak bila saldo tidak mencukupi. Santri mengatur PIN enam angka sendiri dari halaman masuk Keuangan menggunakan kode aktivasi; PIN disimpan sebagai hash dan kode sekali pakai berlaku 12 jam.
- `docker-compose.yml` hanya mengikat port MySQL ke `127.0.0.1`. Untuk akses dari beberapa lokasi, gunakan server web (Apache/Nginx + PHP-FPM), HTTPS, rahasia lingkungan yang aman, backup `mysqldump` terjadwal, serta `COOKIE_SECURE=true` dan `APP_ORIGIN` yang sesuai.

## Perintah validasi

```powershell
php test/DomainTest.php
php bin/migrate.php
```
