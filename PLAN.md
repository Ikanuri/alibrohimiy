# Rencana Pengembangan: Sekretariat, Alumni, dan Super Admin

Disusun dari masukan pemilik aplikasi, berdasarkan versi PHP (commit `6627c6e`).
**Ini rencana. Belum ada kode aplikasi yang diubah.** Potongan kode di bawah
adalah rancangan yang belum dijalankan atau diuji.

## Ringkasan keputusan

| Topik | Keputusan |
|---|---|
| Pembatalan | Super admin bisa membatalkan perubahan apa saja, termasuk yang lama, tanpa membatalkan perubahan lain yang lebih baru |
| Data ganda | NIK tetap opsional (dianjurkan diisi). Cukup peringatan, tidak memblokir |
| Tanggal boyong | Tetap opsional, karena sering tidak diketahui pasti |
| Data alumni | Tambahan yang dibutuhkan hanya **alamat sekarang** (untuk koorda). Pekerjaan, alasan boyong, dan tanggal wafat tidak perlu |
| Cetak | Kartu santri dan surat, dibuat fleksibel: template bisa diunggah dan tata letak bisa diubah |

## Urutan pengerjaan

1. Catat nilai lama di setiap perubahan, dan ganti "hapus" dengan "arsip"
2. Layar pembatalan per kolom
3. Alamat sekarang dan koorda
4. Peringatan data ganda
5. Kartu santri, lalu surat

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
CREATE TABLE koorda_regions (
  koorda_id CHAR(36) NOT NULL,
  regency_code VARCHAR(20) NOT NULL,
  district_code VARCHAR(20) NOT NULL DEFAULT '',  -- '' = seluruh kabupaten
  PRIMARY KEY (regency_code, district_code),
  FOREIGN KEY (koorda_id) REFERENCES koorda(id) ON DELETE CASCADE
);
```

Koorda alumni ditentukan otomatis dari wilayah: cocokkan kecamatan dulu, lalu
kabupaten. Jika alamat sekarang kosong, pakai alamat asal dan **tandai** bahwa
itu perkiraan. Daftar alumni bisa disaring dan diekspor per koorda.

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
- Unggah gambar template (JPG atau PNG).
- Geser posisi nama, NIS, dan QR di layar. QR bisa memakai pembuat QR yang
  sudah ada di aplikasi.
- Simpan tata letak, lalu cetak satu atau banyak lewat dialog cetak browser.

Posisi disimpan dalam persen agar tidak bergantung ukuran layar:

```json
{
  "widthMm": 85.6,
  "heightMm": 54,
  "fields": [
    { "key": "name", "x": 35, "y": 40, "fontPt": 11, "bold": true, "align": "left" },
    { "key": "nis",  "x": 35, "y": 52, "fontPt": 9 },
    { "key": "qr",   "x": 72, "y": 58, "sizePct": 22 }
  ]
}
```

```css
@media print {
  body > *:not(#print-area) { display: none !important; }
  .id-card { width: 85.6mm; height: 54mm; position: relative; break-inside: avoid; }
  .id-card .field { position: absolute; }
}
```

Keamanan unggahan: hanya JPG/PNG (periksa isi file, bukan hanya ekstensinya),
batasi ukuran, simpan di luar folder publik, dan sertakan dalam backup.

### Surat
Template teks yang bisa diedit pengurus, dengan isian otomatis:

```js
const isi = { nama: santri.name, nis: santri.nis, kamar: santri.room };
const html = escapeHtml(template)
  .replace(/\{(\w+)\}/g, (asli, kunci) => kunci in isi ? escapeHtml(isi[kunci]) : asli);
```

## Pertanyaan untuk pemilik

1. Pembatalan penuh berlaku sejak fitur dipasang. Apakah itu cukup?
2. Koorda dibagi per kabupaten, kecamatan, atau gabungan wilayah?
3. Kartu santri perlu foto? Ukurannya berapa, dan dicetak dengan printer apa?
4. Surat apa saja yang paling sering dibuat? Mohon contohnya, dengan data asli
   disamarkan.
5. Jenis perubahan yang dikecualikan dari pembatalan (login, sandi, PIN),
   apakah disetujui?

## Sebelum dipakai dengan data asli

- Buat backup database terjadwal dan coba pulihkan setidaknya sekali.
- Coba setiap migrasi pada salinan database terlebih dahulu.
