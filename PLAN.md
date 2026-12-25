# Rencana Pengembangan: Sekretariat, Alumni, dan Super Admin

Disusun dari masukan pemilik aplikasi, berdasarkan versi PHP (commit `6627c6e`).
**Ini rencana. Belum ada kode aplikasi yang diubah.** Potongan kode di bawah
adalah rancangan yang belum dijalankan atau diuji.

Diperbarui sampai komentar pemilik tanggal 25 Desember 2026, pukul 17.47 WIB.
Pertanyaan yang belum dijawab ada di bagian
[Pertanyaan terbuka](#pertanyaan-terbuka-untuk-pemilik).

## Ringkasan keputusan

| Topik | Keputusan |
|---|---|
| Pembatalan | Super admin bisa membatalkan perubahan apa saja, termasuk yang lama, tanpa membatalkan perubahan lain yang lebih baru |
| Data ganda | NIK tetap opsional (dianjurkan diisi). Cukup peringatan, tidak memblokir |
| Tanggal boyong | Tetap opsional, karena sering tidak diketahui pasti |
| Data alumni | Tambahan yang dibutuhkan hanya **alamat sekarang** (untuk koorda). Pekerjaan, alasan boyong, dan tanggal wafat tidak perlu |
| Koorda | Dibagi menurut jumlah alumni: bisa satu kabupaten, gabungan daerah, atau pecahan kecamatan per kelompok desa. Pembagiannya sering berubah |
| Cetak | Kartu santri dan surat, dibuat fleksibel: template bisa diunggah dan tata letak bisa diubah |
| Kartu santri | Ukuran mengikuti KTP, foto opsional, dicetak dengan printer biasa (A4/folio) |
| Daftar koorda | Menu di tab Alumni. Pengurus koorda dan super admin bisa menambah koorda dan memasukkan alumninya |
| Surat izin | Yang dipakai sekarang: satu kartu buffalo per santri untuk satu tahun ajaran, 12 baris izin. Riwayatnya perlu disimpan |
| Nomor surat | Otomatis, dengan format yang bisa dibuat sendiri oleh pengurus |
| Surat lain | Dibuat lentur agar bisa membuat surat yang bervariasi |

## Urutan pengerjaan

1. Catat nilai lama di setiap perubahan, dan ganti "hapus" dengan "arsip"
2. Layar pembatalan per kolom
3. Alamat sekarang dan koorda
4. Peringatan data ganda
5. Kartu santri
6. Kartu izin dan riwayat izin (menunggu jawaban pertanyaan 1-4), lalu surat lain

Tahap 1 didahulukan karena **nilai yang belum dicatat tidak bisa dikembalikan**.

---

## 1. Pencatatan perubahan dan arsip

### Kondisi sekarang
- Yang bisa dibatalkan hanya perubahan ujian, nilai, bobot fan, dan tarif.
- Pembatalan ditolak jika ada perubahan lebih baru pada data yang sama.
- Perubahan data santri hanya mencatat `statusChanged` dan `nisChanged`,
  bukan nilai lamanya.
- Hapus santri menghapus permanen, termasuk tagihan, pembayaran, tabungan,
  dan nilai.

### Batasan yang perlu diketahui
Pembatalan penuh hanya berlaku **sejak fitur ini dipasang**. Perubahan lama
pada nama, NIK, orang tua, atau kontak tidak tersimpan (kecuali ada backup).
Kelas, kamar, status, alamat, dan NIS punya tabel riwayat sehingga sebagian
masih bisa ditelusuri. Santri yang sudah terhapus tidak bisa dipulihkan dari
aplikasi.

### Format catatan
Kolom `audit_log.metadata` sudah bertipe JSON, jadi tidak perlu tabel baru.
Simpan hanya kolom yang berubah:

```php
// src/Helpers.php
public static function diff(array $before, array $after, array $columns): array
{
    $changes = [];
    foreach ($columns as $col) {
        if (($before[$col] ?? null) !== ($after[$col] ?? null)) {
            $changes[$col] = ['from' => $before[$col] ?? null, 'to' => $after[$col] ?? null];
        }
    }
    return $changes;
}

// src/Routes/StudentRoutes.php, di dalam PUT /api/students/{id}
// $existing = baris sebelum diubah, $updated = baris sesudah diubah
Helpers::audit($db, $auth, 'update', 'student', $existing['id'], [
    'changes' => Helpers::diff($existing, $updated,
        [...array_values(Helpers::STUDENT_COLUMNS), 'nis']),
]);
```

Catatan ini berisi data pribadi, jadi hanya super admin yang boleh membacanya.

### Arsip pengganti hapus

```sql
-- sql/003_student_archive.sql
ALTER TABLE students
  ADD COLUMN archived_at DATETIME(3) NULL,
  ADD COLUMN archived_by CHAR(36) NULL;
```

```php
// DELETE /api/students/{id}: tidak ada data terkait yang dihapus
Db::query($db,
    'UPDATE students SET archived_at = NOW(3), archived_by = ? WHERE id = ?',
    [$auth['user']['id'], $studentId]);
Helpers::audit($db, $auth, 'archive', 'student', $studentId);
```

Hal yang harus ikut disesuaikan:
- Semua daftar, hitungan, ekspor, dan tagihan massal menambahkan
  `archived_at IS NULL`. Ini tersebar di banyak query.
- Baris arsip tetap ada, sehingga NIS-nya tidak dipakai ulang dan NIK-nya
  masih dianggap terpakai.

### Pembayaran dan tabungan
Jangan dihapus. Tandai batal, lalu keluarkan dari penjumlahan:

```sql
ALTER TABLE payments
  ADD COLUMN voided_at DATETIME(3) NULL,
  ADD COLUMN voided_by CHAR(36) NULL,
  ADD COLUMN void_reason VARCHAR(500) NULL;

-- setiap SUM pembayaran
SELECT COALESCE(SUM(amount), 0) FROM payments
WHERE charge_id = ? AND voided_at IS NULL;
```

Untuk tabungan, buat transaksi koreksi (jenis `adjustment_credit` sudah
dikenal aplikasi), bukan mengubah transaksi lama.

## 2. Pembatalan per kolom

Aturannya: membatalkan satu perubahan hanya menyentuh kolom yang diubah oleh
perubahan itu.

Contoh: nomor HP diubah bulan lalu, kamar diubah kemarin. Membatalkan
perubahan nomor HP **tidak** mengubah kamar.

Jika kolom yang **sama** sudah diubah lagi, sistem tidak menimpa diam-diam.
Super admin melihat tiga nilai (sebelum, sesudah, sekarang) lalu memilih.

```php
// POST /api/admin/audit/{id}/revert   body: { "force": ["kolom", ...] }
$changes = $metadata['changes'];
$current = Db::fetchOne($db, "SELECT * FROM {$table} WHERE id = ? FOR UPDATE", [$entityId]);

$apply = [];
$conflicts = [];
foreach ($changes as $col => $change) {
    if (!in_array($col, $allowedColumns, true)) {
        continue; // nama kolom tidak boleh berasal bebas dari data
    }
    if ($current[$col] === $change['to'] || in_array($col, $force, true)) {
        $apply[$col] = $change['from'];
    } else {
        $conflicts[$col] = $change + ['now' => $current[$col]];
    }
}
if ($conflicts !== []) {
    return ['status' => 409, 'json' => ['conflicts' => $conflicts]];
}
// UPDATE hanya kolom di $apply, lalu catat sebagai 'revert' beserta 'changes'-nya,
// sehingga pembatalan itu sendiri juga bisa dibatalkan.
```

### Cakupan "apa saja"

| Jenis | Cara membatalkan |
|---|---|
| Ubah data (santri, tagihan, keluarga, kelas, kamar, admin, kebijakan) | Kembalikan nilai per kolom |
| Tambah data | Arsipkan data yang ditambahkan |
| Hapus data | Buka arsip |
| Impor Excel | Beri satu kode kelompok per impor agar bisa dibatalkan sekaligus |
| Naik kelas massal | Kode kelompok yang sama |
| Pembayaran, tabungan | Catatan batal atau transaksi koreksi |
| Login, logout, ganti sandi, PIN | **Dikecualikan** (tidak bermakna atau berisiko) |

Jika data yang ditambahkan sudah dipakai (misalnya santri sudah punya
pembayaran), tampilkan peringatan sebelum diarsipkan.

## 3. Alamat sekarang dan koorda

Alamat sekarang disimpan **terpisah** dari alamat asal, agar alamat asal tidak
tertimpa.

```sql
ALTER TABLE students
  ADD COLUMN current_regency_code VARCHAR(20) NULL,
  ADD COLUMN current_regency VARCHAR(120) NULL,
  ADD COLUMN current_district_code VARCHAR(20) NULL,
  ADD COLUMN current_district VARCHAR(120) NULL,
  ADD COLUMN current_address TEXT NULL;
-- provinsi dan desa mengikuti pola yang sama

CREATE TABLE koorda (
  id CHAR(36) PRIMARY KEY,
  name VARCHAR(120) NOT NULL UNIQUE
);
-- satu baris = satu wilayah yang masuk ke satu koorda
CREATE TABLE koorda_regions (
  region_code VARCHAR(20) PRIMARY KEY,  -- kode kabupaten, kecamatan, ATAU desa
  koorda_id CHAR(36) NOT NULL,
  FOREIGN KEY (koorda_id) REFERENCES koorda(id) ON DELETE CASCADE
);
```

### Pembagian yang lentur
Koorda dibagi menurut jumlah alumni, dan pembagiannya terus berubah. Karena itu
wilayah bisa dimasukkan di tingkat mana pun, dan **yang paling rinci menang**:

| Kebutuhan | Cara mengaturnya |
|---|---|
| Satu kabupaten jadi satu koorda | Masukkan kode kabupaten |
| Daerah sedikit alumni digabung | Masukkan beberapa kabupaten/kecamatan ke koorda yang sama |
| Kecamatan padat dipecah dua atau tiga | Masukkan desa-desanya ke koorda masing-masing |

```php
// desa -> kecamatan -> kabupaten; yang pertama ketemu dipakai
function koordaFor(array $map, array $alamat): ?string
{
    foreach (['village_code', 'district_code', 'regency_code'] as $level) {
        $code = $alamat[$level] ?? '';
        if ($code !== '' && isset($map[$code])) {
            return $map[$code];
        }
    }
    return null; // tampil sebagai "belum masuk koorda"
}
```

Koorda **dihitung saat ditampilkan**, tidak disimpan di data alumni. Saat
pembagian diubah, semua alumni langsung ikut tanpa diedit satu per satu.
Perubahan pembagian dicatat di log, sehingga bisa dibatalkan.

### Menu "Daftar koorda" di tab Alumni
Pengurus koorda dan super admin bisa menambah, mengubah, dan menghapus koorda,
serta mengatur alumni yang termasuk di dalamnya. Contoh dari pemilik: satu
koorda berisi alumni se-Kabupaten Pamekasan, koorda lain berisi alumni Pragaan
bagian barat (desa Rombasan, Sentol Daya, Sentol Laok, dan seterusnya).

Usulan: anggota ditentukan **otomatis dari wilayah**, dengan pilihan
**memindahkan orang tertentu secara manual** (menimpa hasil otomatis):

```sql
CREATE TABLE koorda_members (
  student_id CHAR(36) PRIMARY KEY,  -- hanya untuk yang dipindah manual
  koorda_id CHAR(36) NOT NULL,
  FOREIGN KEY (student_id) REFERENCES students(id),
  FOREIGN KEY (koorda_id) REFERENCES koorda(id) ON DELETE CASCADE
);
```

Peran yang ada sekarang: super admin, sekretaris, pendidikan, keuangan, dan
alumni. Apakah "pengurus koorda" perlu peran baru masih ditanyakan.

### Layar pengaturan
- Daftar wilayah bertingkat (kabupaten, kecamatan, desa) dengan **jumlah alumni**
  di tiap baris, untuk membantu memutuskan pemecahan atau penggabungan.
- Centang beberapa wilayah, lalu pindahkan ke satu koorda.
- Ringkasan jumlah alumni per koorda, dan daftar yang belum masuk koorda.

Jika alamat sekarang kosong, pakai alamat asal dan **tandai** bahwa itu
perkiraan. Daftar alumni bisa disaring dan diekspor per koorda.

## 4. Peringatan data ganda

NIK tidak diwajibkan. Sistem mencari data yang mirip: nama sama, ditambah salah
satu dari tanggal lahir, nama ayah, atau desa.

```sql
SELECT id, nis, name, birth_date, father_name, village, status
FROM students
WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))
  AND (birth_date = ? OR LOWER(father_name) = LOWER(?) OR village_code = ?)
LIMIT 5;
```

```php
// POST /api/students
if (empty($body['confirmDuplicate']) && $mirip !== []) {
    return ['status' => 409, 'json' => ['possibleDuplicates' => $mirip]];
}
```

Di layar: tampilkan data yang mirip, dengan tombol "Buka data itu" atau "Tetap
simpan sebagai orang berbeda". Untuk impor Excel, baris yang mirip dilaporkan
dan baru disimpan setelah dikonfirmasi.

Pencocokan nama persis tidak menangkap beda ejaan (Muhammad/Mohammad). Itu
bisa ditambahkan belakangan.

## 5. Tanggal boyong (tetap opsional)

Santri sering boyong lewat keluarga dhalem tanpa melapor ke kantor, sehingga
tanggalnya tidak pasti. Tidak diwajibkan. Usulan tambahan (opsional): penanda
ketepatan.

```sql
ALTER TABLE students
  ADD COLUMN departure_precision ENUM('tanggal', 'bulan', 'tahun', 'perkiraan') NULL;
```

## 6. Kartu santri dan surat

### Kartu santri
- Ukuran kartu mengikuti KTP: **85,6 × 54 mm**.
- Unggah gambar template (JPG atau PNG).
- Geser posisi nama, NIS, QR, dan foto di layar. QR bisa memakai pembuat QR yang
  sudah ada di aplikasi.
- **Foto opsional.** Template bisa dibuat dengan atau tanpa kotak foto, dan
  santri tanpa foto tetap bisa dicetak kartunya.
- Simpan tata letak, lalu cetak satu atau banyak lewat dialog cetak browser.

Posisi disimpan dalam persen. Ukuran foto awal 21 × 28 mm mengikuti tampilan
KTP, **perlu dicocokkan dengan mengukur KTP asli** dan bisa diubah:

```json
{
  "widthMm": 85.6,
  "heightMm": 54,
  "fields": [
    { "key": "photo", "x": 72, "y": 22, "widthMm": 21, "heightMm": 28, "optional": true },
    { "key": "name", "x": 5,  "y": 40, "fontPt": 11, "bold": true, "align": "left" },
    { "key": "nis",  "x": 5,  "y": 52, "fontPt": 9 },
    { "key": "qr",   "x": 5,  "y": 65, "sizePct": 18 }
  ]
}
```

Printer biasa cukup: **10 kartu per lembar** A4 atau folio (2 kolom × 5 baris),
dengan garis potong. Cetak pada skala 100% ("ukuran sebenarnya"), sebaiknya di
kertas tebal lalu dilaminasi.

```css
@page { size: A4; margin: 10mm; }
@media print {
  body > *:not(#print-area) { display: none !important; }
  #print-area { display: grid; grid-template-columns: repeat(2, 85.6mm); gap: 1mm; }
  .id-card { width: 85.6mm; height: 54mm; position: relative;
             break-inside: avoid; outline: 0.2mm dashed #999; }
  .id-card .field { position: absolute; }
}
```

Foto dikecilkan sebelum diunggah agar penyimpanan tidak membengkak. Keamanan
unggahan (template dan foto): hanya JPG/PNG (periksa isi file, bukan hanya
ekstensinya), batasi ukuran, simpan di luar folder publik, dan sertakan dalam
backup.

### Kartu izin santri
Surat izin yang dipakai sekarang adalah **satu kertas buffalo per santri,
berlaku satu tahun ajaran**, berisi identitas santri dan tabel 12 baris:

| Alasan izin | Tgl izin | Tgl kembali | Sekretaris | Wali kelas | Keamanan | Ketua pengurus | Katib umum | Pengasuh |
|---|---|---|---|---|---|---|---|---|
| (12 baris) | | | ttd | ttd | ttd | ttd | ttd | ttd |

Rancangan awal (bisa berubah sesuai jawaban pertanyaan 1-4):
- Aplikasi mencetak kartu berisi identitas dan tabel kosong. Tanda tangan tetap
  manual di kertas.
- Petugas mencatat setiap izin di aplikasi sebagai riwayat.
- Sembilan kolom itu lebih muat di kertas mendatar. Perlu dicoba apakah printer
  yang ada bisa menarik kertas buffalo.

```sql
CREATE TABLE student_permits (
  id CHAR(36) PRIMARY KEY,
  student_id CHAR(36) NOT NULL,
  academic_year CHAR(9) NOT NULL,
  letter_number VARCHAR(120) NULL UNIQUE,
  reason VARCHAR(500) NOT NULL,
  leave_date DATE NOT NULL,
  due_date DATE NULL,        -- rencana kembali (usulan, belum ada di kartu)
  returned_date DATE NULL,   -- diisi saat santri kembali
  created_by CHAR(36) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  voided_at DATETIME(3) NULL,  -- dibatalkan, bukan dihapus
  FOREIGN KEY (student_id) REFERENCES students(id)
);
```

### Nomor surat
Pengurus menyusun sendiri formatnya, misalnya
`{urut}/IZN/PPAI/{bulan_romawi}/{tahun}`.

```js
const romawi = ['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII'];
function nomorSurat(format, urut, tgl) {
  const isi = {
    urut: String(urut).padStart(3, '0'),
    bulan: String(tgl.getMonth() + 1).padStart(2, '0'),
    bulan_romawi: romawi[tgl.getMonth()],
    tahun: String(tgl.getFullYear())
  };
  return format.replace(/\{(\w+)\}/g, (asli, k) => Object.hasOwn(isi, k) ? isi[k] : asli);
}
```

Nomor urut diambil di server dengan penguncian (seperti pembuatan NIS), agar dua
petugas tidak mendapat nomor yang sama. Nomor yang sudah terbit tidak berubah
walaupun format diganti.

### Surat lain
Jenis surat tidak dikunci di kode: pengurus bisa menambah, menyalin, dan
mengubah template sendiri.

- Pilih kertas A4 atau folio, unggah gambar kop surat (opsional).
- Isian otomatis dari data santri: `{nama}`, `{nis}`, `{kelas}`, `{kamar}`,
  `{alamat}`, `{nama_ayah}`, `{tanggal_hari_ini}`, `{nomor_surat}`.
- Isian tambahan per template, ditanyakan saat surat dibuat.
- Bagian tanda tangan bisa diatur (jabatan dan nama).

```js
const html = escapeHtml(template.body)
  .replace(/\{(\w+)\}/g, (asli, kunci) =>
    Object.hasOwn(isi, kunci) ? escapeHtml(isi[kunci]) : asli);
```

## Sudah dijawab pemilik
- Pembatalan berlaku sejak fitur dipasang: cukup.
- Login, ganti sandi, dan PIN dikecualikan dari pembatalan: setuju.
- Koorda: dibagi menurut jumlah alumni dan akan terus berubah.
- Kartu santri: foto opsional, ukuran seperti KTP, printer biasa (A4/folio).
- Surat izin: nomor otomatis dengan format buatan pengurus, riwayat disimpan.
- Contoh surat izin belum ada. Yang dipakai: kartu buffalo 12 baris.

## Pertanyaan terbuka untuk pemilik
1. Kartu izin buffalo tetap dipakai, diganti surat per izin, atau dua-duanya?
   Kalau tetap kartu, nomor surat itu satu per kartu atau satu per baris izin?
2. Enam tanda tangan itu selalu wajib semua, atau tergantung jenis izin
   (misalnya pulang dibanding keluar sebentar)? Cukup di kertas, atau perlu
   juga dicatat di aplikasi?
3. Kalau 12 baris penuh sebelum tahun ajaran habis, boleh dibuatkan kartu baru,
   atau itu batas maksimal izin?
4. Perlu peringatan di aplikasi untuk santri yang belum kembali lewat tanggalnya?
5. "Pengurus koorda" itu sama dengan admin alumni, atau akun tersendiri untuk
   tiap koorda? Kalau tersendiri, apakah hanya boleh melihat alumni koordanya?

Pertanyaan 1-4 hanya menahan bagian izin, dan pertanyaan 5 menahan hak akses
koorda. Tahap lain bisa berjalan.

## Sebelum dipakai dengan data asli

- Buat backup database terjadwal dan coba pulihkan setidaknya sekali.
- Coba setiap migrasi pada salinan database terlebih dahulu.
