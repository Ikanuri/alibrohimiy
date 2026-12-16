# Catatan Analisis: Fitur Sekretaris & Alumni

Catatan ini untuk pemilik repo (source) sebagai tanggapan atas kesan bahwa
"masih ada yang kurang di bagian sekretaris & alumni, tapi belum tahu apa".

Dasar analisis: pembacaan kode (skema database, endpoint `/api/students*`,
`renderStudents` dan `renderAlumni` di `app.js`). Aplikasi **belum dijalankan
atau diuji**, jadi semua poin di bawah adalah dugaan dari kode, bukan hasil
pemakaian nyata. Mohon dikoreksi kalau ada yang tidak sesuai kebutuhan pondok.

## Yang sudah ada

- **Sekretaris:** pendaftaran dengan nomor induk (NIS) otomatis, koreksi NIS
  yang tercatat, riwayat kelas/kamar/status, pemeriksaan Kartu Keluarga (KK),
  impor dan ekspor Excel, filter wilayah.
- **Alumni:** peran admin alumni tersendiri, filter hidup/wafat, jenis
  kelamin, dan wilayah (kabupaten, kecamatan, desa), impor dan ekspor Excel.

## Kemungkinan penyebab "ada yang kurang"

### 1. Data alumni belum punya konsep alumni sendiri
Alumni hanyalah santri dengan status `alumni`. Kolom khusus alumni baru:
tanggal boyong, kontak alumni, dan penanda wafat. Belum ada:
- pekerjaan/profesi, alamat tempat tinggal sekarang (yang ada hanya alamat asal),
  status pernikahan, pendidikan lanjutan, kegiatan di masyarakat;
- tanggal wafat, angkatan (yang ada hanya tahun masuk), alasan boyong
  (lulus, keluar, dikeluarkan);
- lebih dari satu kontak (kontak alumni hanya satu kolom teks).

Untuk pendataan alumni, ini kemungkinan celah terbesar.

### 2. Perpindahan santri menjadi alumni belum dijaga
Alasan perubahan status memang dicatat, tetapi saat status menjadi alumni:
- kamar dan kelas tidak otomatis dikosongkan;
- tanggal boyong tidak diwajibkan oleh server (UI belum diperiksa).

Akibatnya bisa ada alumni yang masih tercatat punya kamar/kelas, atau tidak
punya tanggal boyong.

### 3. Tidak ada pengecekan data ganda
NIK bersifat opsional dan NIS dibuat otomatis, sehingga orang yang sama
(nama, tanggal lahir, dan orang tua sama) bisa terdaftar dua kali. Risiko ini
besar saat alumni lama dimasukkan manual atau lewat impor Excel.

### 4. Belum ada keluaran berupa dokumen
Tidak ditemukan fitur cetak/PDF. Kartu santri, surat keterangan, dan rekap
per angkatan atau per wilayah hanya bisa lewat Excel. Tidak ada foto santri
(KK sengaja tidak disimpan di sistem).

### 5. Dashboard dan statistik masih sederhana
Yang ada: jumlah putra/putri per status dan sebaran wilayah. Belum ada:
jumlah per angkatan, tren masuk/boyong per tahun, daftar alumni tanpa kontak.

### 6. Kualitas data
- Format nomor kontak (orang tua dan alumni) tidak divalidasi.
- Alamat disimpan sebagai teks per tingkat wilayah, dengan cache wilayah di
  browser, sehingga penulisannya bisa tidak seragam.

### 7. Hal teknis yang bisa menghambat
- Seluruh data santri dimuat ke browser lalu disaring di sana; bisa melambat
  ketika datanya mencapai ribuan.
- Masih ada `console.log` untuk debugging di jalur impor/ekspor.

## Pertanyaan untuk pemilik repo

1. Rasa "kurang" itu paling dekat ke yang mana: **isi data** (poin 1),
   **alur kerja** (poin 2-3), atau **keluaran/laporan** (poin 4-5)?
2. Data alumni terutama dipakai untuk apa: pendataan dan silaturahmi,
   undangan acara, atau pelaporan?
3. Adakah kejadian nyata saat memakai aplikasi yang terasa kurang? Contoh
   kasus nyata lebih berguna daripada dugaan di atas.

## Usulan langkah awal (kecil dan aman, bila disetujui)

- Tambah kolom khusus alumni lewat migrasi baru (`010_*.sql`).
- Tambah validasi saat status berubah menjadi alumni: tanggal boyong wajib,
  kamar dan kelas dikosongkan.

Belum ada perubahan kode yang dikerjakan untuk usulan ini.
