# Catatan Serah Terima

Apa yang sudah dibuat, keputusan di baliknya, dan hal yang mudah terlewat.
Yang belum dikerjakan ada di [PLAN.md](PLAN.md).

## Memasang

1. Backup database.
2. Jalankan `php bin/migrate.php` dari folder `backend`. Ada tiga migrasi baru:
   `003`, `004`, dan `005`.
3. Mulai sekarang, backup harus mencakup folder `backend/storage/uploads` (foto,
   latar kartu, kop surat). `mysqldump` saja tidak cukup.

Migrasi yang gagal di tengah jalan tidak bisa langsung diulang, karena MySQL
tidak membatalkan `ALTER TABLE`. Pulihkan dari backup, lalu coba lagi.

## Yang sudah dibuat

| Fitur | Letak di aplikasi | Kode utama |
|---|---|---|
| Batalkan perubahan per isian | Akun & audit | `backend/src/ChangeLog.php`, `Reverter.php` |
| Arsip pengganti hapus permanen | Akun & audit | `StudentRoutes.php`, `AdminRoutes.php` |
| Peringatan data ganda (formulir dan impor) | Data santri, Alumni | `Helpers::findSimilarStudents` |
| Alamat sekarang, tanda "tanggal boyong perkiraan" | Formulir alumni | `Domain.php` |
| Daftar koorda | Alumni | `KoordaRoutes.php` |
| Kartu santri dan surat | Kartu & surat | `DocumentRoutes.php`, `Uploads.php` |

Tampilan semua fitur ini ada di `features.js`, yang dimuat sebelum `app.js`.

## Keputusan

### Pembatalan
- Hanya berlaku untuk perubahan **sejak migrasi 003**. Nilai yang lebih lama tidak
  pernah dicatat. Pengecualian: catatan lama untuk ujian, nilai, bobot fan, dan
  tarif yang memang sudah menyimpan nilai lama.
- Hanya isian yang diubah oleh catatan itu yang dikembalikan. Jika isian yang sama
  sudah diubah lagi, super admin memilih nilainya.
- Beberapa kolom selalu dikembalikan bersama, misalnya seluruh alamat (`GROUPS` di
  `ChangeLog.php`), supaya tidak ada desa dari satu tempat dan kabupaten dari
  tempat lain.
- Membatalkan "tambah data" tidak menghapus: santri diarsipkan, pembayaran ditandai
  batal, dan tabungan dikoreksi dengan transaksi baru.
- Satu impor Excel bisa dibatalkan sekaligus.
- Pembatalan juga tercatat, jadi bisa dibatalkan lagi.
- Login, ganti sandi, dan PIN dikecualikan. Akun admin yang dihapus lalu dipulihkan
  tidak mendapat sandi lamanya; sandinya harus di-reset.

### Arsip
- NIS dan NIK orang di arsip tetap dianggap terpakai.
- Yang bisa memulihkan arsip hanya super admin.

### Koorda
- Dihitung saat ditampilkan, tidak disimpan di data alumni. Urutannya: pindahan
  manual, desa, kecamatan, kabupaten.
- Wilayah dicocokkan dengan **nama**, bukan kode seperti di rencana awal, karena
  data dari Excel tidak punya kode wilayah. "Kabupaten Sumenep" dan "SUMENEP"
  dianggap sama. Salah eja nama wilayah akan dianggap wilayah lain.
- Kalau alamat sekarang kosong, alamat asal dipakai dan ditandai perkiraan.
- Jumlah alumni termasuk yang sudah wafat.
- Pengurus koorda tidak masuk ke aplikasi (jawaban pemilik). Yang mengatur koorda:
  super admin dan admin alumni. Admin alumni ini **asumsi**, belum dipastikan.

### Data ganda
- NIK tetap opsional. Data dianggap mirip kalau namanya sama persis, ditambah
  tanggal lahir, nama ayah, atau desa yang sama. Kalau ketiga isian itu kosong,
  nama yang sama **tidak** memunculkan peringatan.

### Kartu dan surat
- Ukuran kartu 85,6 × 54 mm, 10 kartu per lembar A4 atau folio.
- Ukuran foto 21 × 28 mm adalah **perkiraan**, belum diukur dari KTP asli.
- Foto dikecilkan di browser sebelum diunggah. Berkas lama tidak dihapus supaya
  pergantian foto bisa dibatalkan, jadi folder unggahan akan terus bertambah.
- Surat yang dicetak tidak disimpan, dan nomornya diketik sendiri.
- Kartu izin tidak dibuat, karena menurut pemilik aplikasi tidak perlu mencetaknya.

### Beda dari rencana awal
- Perubahan disimpan di kolom baru `audit_log.changes`, bukan di `metadata`.
- Tanggal boyong hanya punya tanda "perkiraan", bukan empat tingkat ketepatan.
- Alasan pembatalan pembayaran tidak disimpan.

## Kalau menambah kode

- **Setiap perubahan data baru harus dicatat**, kalau tidak, ia tidak bisa
  dibatalkan. Di dalam `Db::transaction`:

  ```php
  ChangeLog::track($db, 'rooms', ['id' => $id]);         // SEBELUM mengubah
  Db::query($db, 'UPDATE rooms SET ...');
  Helpers::audit($db, $auth, 'update', 'room', $id);     // SESUDAH mengubah
  ```

  Tabel baru didaftarkan di `ChangeLog::TABLES`, dari induk ke anak.
- Kueri santri baru perlu `archived_at IS NULL`. Penjumlahan pembayaran perlu
  `voided_at IS NULL`.
- Kolom Excel ada di dua tempat dan harus sama: `EXCEL_COLUMNS` (server) dan
  `EXPORT_COLUMNS` (`app.js`).
- Berkas statis baru harus didaftarkan di `App::tryServeStatic`. Tanpa itu
  hasilnya 404.
- `undo` adalah kata khusus di MariaDB, jangan dipakai sebagai nama alias.

## Pengujian

Sudah diuji (26 Desember 2026):
- `php backend/test/DomainTest.php`: 13 lulus.
- 89 pemeriksaan API di MySQL 8.0.46 dan MariaDB 10.11: semua lulus.
- Alur layar di Chromium sebagai super admin, sekretaris, dan admin alumni,
  termasuk hasil cetak ke PDF.
- Lebar layar HP (390 px), hanya tampilannya.

Skrip uji API dan layar tidak ikut disimpan di repo.

**Belum diuji:** Windows/Laragon, printer sungguhan, dan data dalam jumlah besar.

## Temuan lain yang belum diperbaiki

- Belanja koperasi dibatasi 30 transaksi per 15 menit per alamat IP, dan transaksi
  yang berhasil ikut dihitung. Saat ramai, kasir bisa tertahan.
- Nomor kuitansi memakai tanggal UTC. Pembayaran sebelum pukul 07.00 WIB mendapat
  tanggal kemarin.
- Server menerima nomor kontak yang tidak valid, dan wilayah hanya diwajibkan di
  formulir (impor Excel boleh tanpa wilayah).
