# Changelog

Catatan teknis perubahan. Format mengikuti [Keep a Changelog](https://keepachangelog.com/id-ID/1.1.0/) dan penomoran [Semantic Versioning](https://semver.org/lang/id/).
Selama versi masih `0.x`, aplikasi belum dirilis dan perubahan yang tidak kompatibel masih bisa terjadi.

## [0.1.2] - 2026-12-26

### Ditambahkan
- Isian alamat (dusun, desa, kecamatan, kabupaten) di kartu santri, dengan label dan lebar teks yang bisa diatur. Pada template yang sudah tersimpan, isian ini tersembunyi sampai dicentang.

## [0.1.1] - 2026-12-26

### Ditambahkan
- Isian tetala, nama ayah, dan nama ibu di kartu santri, dengan label yang bisa diubah. Pada template yang sudah tersimpan, ketiganya tersembunyi sampai dicentang.
- Tombol untuk menambah dan menghapus baris tanda tangan di template surat.
- Pesan "Template tersimpan" setelah menyimpan template kartu atau surat.

### Diperbaiki
- Menyimpan template surat tidak lagi memunculkan baris tanda tangan baru.

## [0.1.0] - belum dirilis

### Ditambahkan
- Pembatalan per isian di log audit, dengan pilihan nilai bila isian sudah diubah lagi.
- Pembatalan satu impor Excel sekaligus.
- Arsip santri dan alumni yang bisa dipulihkan.
- Peringatan data ganda di formulir dan impor Excel.
- Alamat sekarang untuk alumni dan tanda tanggal boyong perkiraan.
- Daftar koorda dengan pembagian per kabupaten, kecamatan, atau desa, serta ekspor.
- Foto santri (opsional).
- Template kartu santri dan template surat, dengan cetak dari browser.
- Nomor versi aplikasi (`VERSION`, `GET /health`, bagian bawah halaman).

### Diubah
- Menghapus santri sekarang mengarsipkan, tidak lagi menghapus permanen.
- Pembayaran yang dibatalkan ditandai, tidak dihapus, dan tidak ikut dijumlahkan.
- Kolom Excel bertambah: tanggal boyong perkiraan dan alamat sekarang.
- Log audit menampilkan nilai sebelum dan sesudah, serta bisa dicari.

### Database
- Migrasi `003`, `004`, dan `005`. Jalankan `php bin/migrate.php` dari folder `backend`.
- Folder `backend/storage/uploads` harus ikut dibackup.

### Dasar proyek
- Data santri dan alumni, pendidikan (ujian, nilai, komentar), keuangan (tarif, tagihan, tabungan, koperasi), akun admin per peran, serta impor dan ekspor Excel.
