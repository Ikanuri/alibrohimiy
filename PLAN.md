# Rencana Pengembangan: yang Belum Dikerjakan

Diperbarui 26 Desember 2026. Bagian yang sudah dibuat (pembatalan per isian,
arsip, alamat sekarang, koorda, peringatan data ganda, kartu santri, dan surat)
sudah dihapus dari sini. Catatannya ada di [handoff.md](handoff.md).

Potongan kode di bawah adalah rancangan yang belum dijalankan atau diuji.

## Pertanyaan terbuka untuk pemilik

1. Jadi untuk izin, aplikasi cukup mencatat riwayat (alasan, tanggal izin,
   tanggal kembali), tanpa mencetak apa pun?
2. Nomor surat otomatis masih perlu atau tidak, misalnya untuk surat jenis lain?

Pertanyaan 1 menahan bagian 1, dan pertanyaan 2 menahan bagian 2.

## 1. Riwayat izin santri

Jawaban pemilik (komentar 25 Desember 2026):
- Yang dipakai tetap kartu buffalo. Tidak ada surat terpisah untuk tiap izin.
- Semua tanda tangan di kartu wajib.
- Aplikasi tidak perlu membuat kartunya.
- Tidak perlu peringatan untuk santri yang terlambat kembali.

Isi kartu sekarang: satu kartu per santri untuk satu tahun ajaran, 12 baris
(alasan izin, tanggal izin, tanggal kembali, dan enam tanda tangan).

Rancangan: petugas mencatat setiap izin sebagai riwayat santri.

```sql
CREATE TABLE student_permits (
  id CHAR(36) PRIMARY KEY,
  student_id CHAR(36) NOT NULL,
  academic_year CHAR(9) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  leave_date DATE NOT NULL,
  returned_date DATE NULL,     -- diisi saat santri kembali
  created_by CHAR(36) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  voided_at DATETIME(3) NULL,  -- dibatalkan, bukan dihapus
  FOREIGN KEY (student_id) REFERENCES students(id)
);
```

Agar izin juga bisa dibatalkan super admin, daftarkan tabel ini di
`ChangeLog::TABLES` (caranya ada di handoff.md).

## 2. Nomor surat otomatis

Sekarang nomor surat diketik sendiri lewat isian `{nomor_surat}`. Jika nomor
otomatis tetap diperlukan, pengurus menyusun formatnya sendiri, misalnya
`{urut}/SK/PPAI/{bulan_romawi}/{tahun}`.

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

## 3. Bisa ditambahkan belakangan

- Peringatan data ganda untuk beda ejaan nama (Muhammad/Mohammad). Sekarang nama
  harus sama persis.

## Sebelum dipakai dengan data asli

- Buat backup database terjadwal, sertakan folder `backend/storage/uploads`, dan
  coba pulihkan setidaknya sekali.
- Coba setiap migrasi pada salinan database terlebih dahulu.
- Ukur foto pada KTP asli, lalu sesuaikan ukuran foto di template kartu.
- Coba cetak satu lembar kartu dengan printer yang dipakai (skala 100%).
