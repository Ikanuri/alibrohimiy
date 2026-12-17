# Catatan Analisis: Fitur Sekretaris & Alumni

Catatan ini untuk pemilik repo (source) sebagai tanggapan atas kesan bahwa
"masih ada yang kurang di bagian sekretaris & alumni, tapi belum tahu apa".

Dasar analisis: pembacaan kode (skema database, endpoint `/api/students*`,
`renderStudents` dan `renderAlumni` di `app.js`). Aplikasi sudah dijalankan di lingkungan uji (data kosong) dan poin 2 dan 3
diuji lewat API; poin lain masih dugaan dari kode, bukan hasil pemakaian nyata. Mohon dikoreksi kalau ada yang tidak sesuai kebutuhan pondok.

Semua gambar memakai data uji palsu pada database kosong, bukan data pondok.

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

### 2. Tanggal boyong tidak diwajibkan saat santri menjadi alumni
Sudah diuji di aplikasi yang dijalankan: saat status diubah menjadi alumni,
kamar dan kelas **otomatis dikosongkan** (sudah benar), dan alasan perubahan
dicatat. Namun santri bisa menjadi alumni **tanpa tanggal boyong**, sehingga
data alumni bisa tidak punya tanggal keluar. Hal yang sama terjadi di tampilan
(form Ubah data santri): status diganti ke Alumni, alasan diisi, lalu disimpan
tanpa tanggal boyong, dan tidak ada peringatan.

![Form ubah santri menjadi alumni, tanggal boyong tidak diminta](catatan-gambar/ubah-alumni-tanpa-boyong.png)

Hasilnya langsung masuk daftar alumni. Dua baris pertama dibuat lewat API tanpa
wilayah, sehingga kolom desa, kecamatan, dan kabupaten kosong (lihat poin 6):

![Daftar alumni setelah perubahan](catatan-gambar/hasil-daftar-alumni.png)

### 3. Tidak ada pengecekan data ganda
Sudah diuji: mendaftarkan dua kali data yang persis sama (nama, tanggal lahir,
orang tua) **diterima**, dan menghasilkan dua NIS berbeda (14420000 dan
14420001). NIK opsional dan NIS dibuat otomatis, sehingga risikonya besar saat
alumni lama dimasukkan manual atau lewat impor Excel. Hal yang sama terjadi
lewat tampilan: dua "Aisyah Uji" dengan data sama tersimpan sebagai dua santri.

![Dua santri bernama sama dengan NIS berbeda](catatan-gambar/data-ganda.png)

### 4. Belum ada keluaran berupa dokumen
Tidak ditemukan fitur cetak/PDF. Kartu santri, surat keterangan, dan rekap
per angkatan atau per wilayah hanya bisa lewat Excel. Tidak ada foto santri
(KK sengaja tidak disimpan di sistem).

### 5. Dashboard dan statistik masih sederhana
Yang ada: jumlah putra/putri per status dan sebaran wilayah. Belum ada:
jumlah per angkatan, tren masuk/boyong per tahun, daftar alumni tanpa kontak.

### 6. Kualitas data
- Form di tampilan mewajibkan provinsi, kabupaten, kecamatan, dan desa, tetapi
  server (API) menerima data tanpa wilayah. Data dari impor Excel atau API bisa
  masuk tanpa alamat; contohnya di daftar alumni kolom desa, kecamatan, dan
  kabupaten tampil "—".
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
- Wajibkan tanggal boyong saat status berubah menjadi alumni.
- Beri peringatan bila ada data yang tampak ganda saat mendaftar.

Belum ada perubahan kode yang dikerjakan untuk usulan ini.
