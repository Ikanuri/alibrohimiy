# Backend Pondok Pesantren Al-ibrohimiy

Backend ini memakai Node.js, Express, dan PostgreSQL, serta menyajikan antarmuka dari folder induk. Login admin berlaku untuk semua modul. Data santri/alumni, pendidikan, dan keuangan dibaca dan disimpan melalui API; data lama di `localStorage` tidak diimpor otomatis. Cache daftar wilayah saja tetap disimpan lokal. Jangan masukkan data pribadi nyata sebelum seluruh alur dan pengamanan selesai diuji.

## Persiapan lokal

1. Pasang Node.js 20 atau lebih baru dan Docker Desktop.
2. Salin `.env.example` menjadi `.env`, lalu ganti nilai `POSTGRES_PASSWORD` dan bagian kata sandi dalam `DATABASE_URL` dengan kata sandi yang sama. Jika kata sandi berisi karakter khusus URL, gunakan bentuk percent-encoded di `DATABASE_URL`. Jangan membagikan atau memasukkan `.env` ke Git.
3. Jalankan PostgreSQL lokal:

   ```powershell
   docker compose up -d
   ```

4. Pasang dependensi, lalu buat tabel:

   ```powershell
   npm install
   npm run migrate
   ```

5. Buat super admin pertama. Gunakan kata sandi unik dengan panjang minimal 16 karakter:

   ```powershell
   $env:BOOTSTRAP_ADMIN_EMAIL = "admin@example.org"
   $env:BOOTSTRAP_ADMIN_PASSWORD = "ganti-dengan-kata-sandi-kuat-anda"
   npm run bootstrap:admin
   Remove-Item Env:BOOTSTRAP_ADMIN_EMAIL
   Remove-Item Env:BOOTSTRAP_ADMIN_PASSWORD
   ```

   Perintah ini hanya membuat super admin jika belum ada. Tidak ada akun atau kata sandi bawaan; kata sandi harus 16–72 byte UTF-8.

6. Jalankan API dan cek `http://localhost:3000/health`:

   ```powershell
   npm start
   ```

Endpoint API memakai prefiks `/api`. Buka `http://localhost:3000/`, lalu masuk menggunakan akun admin yang sudah dibuat. Login melalui `POST /api/auth/login`; respons memberikan token CSRF yang harus disertakan sebagai header `X-CSRF-Token` pada permintaan perubahan data. Cookie sesi bersifat `HttpOnly`, `SameSite=Strict`, dan token sesi di-hash sebelum disimpan di database.

## Endpoint utama

| Modul | Endpoint |
| --- | --- |
| Sesi/admin | `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`, `POST /api/auth/change-password`, `/api/admin/users` |
| Santri/alumni | `GET/POST /api/students`, `GET/PUT /api/students/:id`, `PATCH /api/students/:id/family-card-verification`, `/api/classes`, `/api/rooms` |
| Pendidikan | `/api/education/exams` (termasuk pembuatan batch), `/api/education/gradebook`, `/api/education/exams/:examId/scores/:studentId`, `/api/education/fan-weights`, `/api/education/comments` |
| Keuangan | `/api/finance/policies/:academicYear`, `/api/finance/fees`, `/api/finance/fees/:feeId/charges`, `/api/finance/fees/:feeId/charges/all`, `/api/finance/families`, `/api/finance/charge-report`, `/api/finance/students/:studentId/charges`, `/api/finance/charges/:chargeId/payments`, `/api/finance/students/:studentId/savings`, `/api/finance/cooperative/purchases` |
| PIN koperasi | `/api/finance/students/:studentId/qr`, `/api/finance/students/:studentId/pin-activation`, `/api/student/pin/setup` |
| Operasional | `GET /health`, `GET /api/admin/audit` |

Endpoint perubahan yang dikelola admin memerlukan sesi aktif dan token CSRF. Pengecualian adalah pengaturan PIN santri: endpoint publik hanya menerima NIS, kode aktivasi sekali pakai, dan PIN enam angka, serta dibatasi percobaannya. API membatasi hak akses admin berdasarkan peran di server, bukan pilihan peran pada UI.

## Peran

- `superadmin`: mengelola admin, data, pendidikan, keuangan, alumni, dan audit.
- `secretary`: mengelola pendaftaran, penempatan kelas/kamar, pemeriksaan data, dan status santri/alumni.
- `education`: mengelola ujian, bobot fan, nilai, serta komentar wali kelas; akses data pribadi santri dibatasi.
- `finance`: mengelola biaya, tagihan, potongan, dan pembayaran.
- `alumni`: hanya dapat membuat data berstatus alumni dan mengubah data alumni, bukan mendaftarkan santri aktif.

## Catatan data dan produksi

- NIS dibuat di server dalam transaksi database, unik, dan mempertahankan urutan historis saat koreksi NIS.
- Riwayat ujian menyimpan peserta, NIS/nama, kelas/rombongan, dan nilai secara permanen per ujian. Perubahan status/penempatan santri tidak menghapus arsip; migrasi `006_exam_score_participant_snapshots.sql` menambahkan snapshot peserta dan mengisi arsip dari nilai yang sudah tersimpan. Setelah mengambil backup, jalankan `npm run migrate` agar database lama memakai skema ini.
- NIK berupa 16 digit dan opsional. Formulir menerima NIK kosong untuk santri/alumni lama; bila diisi, nilainya divalidasi dan dijaga unik. Migrasi `002_optional_student_nik.sql` menambahkan kolom nullable tanpa mengubah data santri lama.
- Tanggal masuk Hijriah disimpan sebagai teks `YYYY-MM-DD`; backend tidak mengonversi tanggal Hijriah/Masehi. Verifikasi tetap perlu mengikuti kalender resmi pondok.
- Skema menyimpan riwayat status, penempatan, tempat tinggal, dan audit perubahan.
- Setiap perubahan status santri/alumni harus mencantumkan alasan.
- Pemeriksaan kecocokan data dengan kartu keluarga dicatat sebagai status dan catatan sekretariat; foto/nomor kartu keluarga tidak disimpan oleh backend ini.
- Perubahan template biaya tidak mengubah tagihan lama yang sudah dibuat; tagihan menyimpan nominal tersendiri agar riwayat pembayaran tetap konsisten.
- Sebelum membuat biaya, simpan kebijakan untuk tahun ajaran: tanggal awal/akhir dan persentase diskon saudara. Tarif dapat diterapkan kepada santri aktif sekarang atau disimpan dulu tanpa membuat tagihan.
- Tandai keluarga setelah memeriksa bahwa santri memiliki orang tua yang sama. Saudara yang lebih dahulu terdaftar membayar penuh; diskon kebijakan berlaku pada tagihan saudara berikutnya hanya untuk tarif yang mengizinkannya.
- Untuk santri yang masuk di tengah tahun, admin dapat mengubah nominal tagihan per santri, tetapi harus mencatat alasan. Penyesuaian tidak mengubah nominal dasar maupun tagihan santri lain.
- Tarif yang sudah ada dapat diterapkan kemudian kepada santri tertentu, termasuk santri baru; sistem tetap menerapkan kelas yang sesuai serta snapshot keringanan saudara saat tagihan dibuat.
- Tabungan hanya berubah melalui transaksi setoran atau penarikan; penarikan dan pembelian koperasi ditolak bila saldo tidak mencukupi. Santri mengatur PIN enam angka sendiri dari halaman masuk Keuangan menggunakan kode aktivasi; PIN disimpan sebagai hash dan kode sekali pakai berlaku 12 jam.
- Antarmuka menggunakan satu sesi admin untuk semua modul. Simpan perubahan hanya ketika permintaan API berhasil; jika sesi kedaluwarsa, masuk kembali. Data lama dari versi prototipe tidak dipindahkan otomatis.
- `docker-compose.yml` hanya mengikat port PostgreSQL ke `127.0.0.1`. Untuk akses dari beberapa lokasi, gunakan server terkelola, HTTPS, rahasia lingkungan yang aman, backup terjadwal, serta `COOKIE_SECURE=true` dan `APP_ORIGIN` yang sesuai.
- Integrasi ini masih perlu diuji menyeluruh, termasuk hak akses tiap peran, pemulihan backup, dan konfigurasi deployment. Impor/ekspor Excel dan pembuatan PDF belum termasuk. Jangan gunakan data produksi sebelum pengujian tersebut selesai.

## Perintah validasi

```powershell
npm test
npm run migrate
```
