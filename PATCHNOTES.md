# Catatan Rilis

Ringkasan bergambar untuk pengguna. Rincian teknis ada di [CHANGELOG.md](CHANGELOG.md).
Semua nama, foto, dan data pada gambar adalah **data contoh**.

## 0.1.2 (26 Desember 2026)

Tidak ada migrasi database baru.

### Kartu santri: alamat

Kartu bisa memuat alamat (dusun, desa, kecamatan, kabupaten). Label dan lebar teksnya bisa diatur. Pada template yang sudah tersimpan, isian ini tersembunyi sampai dicentang.

![Kartu santri dengan alamat](docs/patchnotes/0.1.2/01-kartu-santri.png)

## 0.1.1 (26 Desember 2026)

Tidak ada migrasi database baru.

### Kartu santri: tetala dan nama orang tua

Kartu bisa memuat tetala, nama ayah, dan nama ibu. Labelnya bisa diubah atau dikosongkan. Pada template yang sudah tersimpan, ketiganya tersembunyi sampai dicentang.

![Kartu santri dengan tetala, nama ayah, dan nama ibu](docs/patchnotes/0.1.1/01-kartu-santri.png)

### Surat: tanda tangan

Menyimpan template tidak lagi memunculkan baris tanda tangan baru. Baris ditambah lewat tombol **Tambah tanda tangan** dan bisa dihapus.

![Baris tanda tangan dengan tombol tambah dan pesan tersimpan](docs/patchnotes/0.1.1/02-tanda-tangan.png)

## 0.1.0 (belum dirilis)

Gambar diambil di Chromium dengan layar 1280 × 800 (kepadatan 2×). Hasil cetak diambil dari PDF, bukan printer sungguhan.

**Sebelum memasang:** backup database, jalankan `php bin/migrate.php` dari folder `backend`, lalu ikutkan folder `backend/storage/uploads` dalam backup.

### Data santri

Daftar santri dengan pencarian, filter, dan ekspor.

![Data santri](docs/patchnotes/0.1.0/01-data-santri.png)


### Foto santri

Foto bersifat opsional dan dipakai pada kartu santri.

![Foto santri](docs/patchnotes/0.1.0/02-foto-santri.png)


### Peringatan data ganda

Saat orang yang mirip sudah tercatat, Anda bisa membuka data lama atau tetap menyimpan sebagai orang berbeda. Impor Excel juga menahan baris yang mirip sampai dikonfirmasi.

![Peringatan data ganda](docs/patchnotes/0.1.0/03-data-ganda.png)

![Peringatan data ganda](docs/patchnotes/0.1.0/13-impor.png)


### Alamat sekarang alumni

Alamat sekarang disimpan terpisah dari alamat asal. Tanggal boyong bisa ditandai sebagai perkiraan.

![Alamat sekarang alumni](docs/patchnotes/0.1.0/04-alamat-sekarang.png)

![Alamat sekarang alumni](docs/patchnotes/0.1.0/07-data-alumni.png)


### Daftar koorda

Bagi alumni ke koorda per kabupaten, kecamatan, atau desa. Jumlah anggota dihitung otomatis.

![Daftar koorda](docs/patchnotes/0.1.0/05-daftar-koorda.png)

![Daftar koorda](docs/patchnotes/0.1.0/06-pembagian-wilayah.png)


### Kartu santri

Unggah latar sendiri, geser posisi isian, lalu cetak 10 kartu per lembar.

![Kartu santri](docs/patchnotes/0.1.0/08-desain-kartu.png)

![Kartu santri](docs/patchnotes/0.1.0/14-hasil-cetak-kartu.png)


### Surat

Buat template dengan kop surat. Data santri terisi otomatis.

![Surat](docs/patchnotes/0.1.0/09-surat.png)

![Surat](docs/patchnotes/0.1.0/15-hasil-cetak-surat.png)


### Log audit dan pembatalan

Super admin membatalkan satu perubahan tanpa mengganggu perubahan lain. Bila isian yang sama sudah diubah lagi, ia memilih nilainya.

![Log audit dan pembatalan](docs/patchnotes/0.1.0/10-log-audit.png)

![Log audit dan pembatalan](docs/patchnotes/0.1.0/11-pilih-nilai.png)


### Arsip

Data yang dihapus bisa dipulihkan.

![Arsip](docs/patchnotes/0.1.0/12-arsip.png)
