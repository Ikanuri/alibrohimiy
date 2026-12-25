# alibrohimiy-php
untuk aplikasi manajemen pondok pesantren al-ibrohimiy, mulai dari sekretariat, pendidikan, keuangan, alumni, dan lain-lain

(((setup)))
1. download LARAGON, start all
2. buat Database di MySQL Laragon
3. salin .env.example , kemudian ubah nama menjadi .env
4. atur alamat ip komputer di file .env (cek alamat ip komputer menggunakan ipconfig di cmd)
5. migrasi database. caranya, buka terminal laragon yang sudah ada di folder backend, jalankan perintah
```bat
php bin/migrate.php
```
6. buat akun super admin pertama (lihat di PANDUAN-SETUP-KOMPUTER-PONDOK.md)

(((jalankan aplikasi)))
1. jalankan php dulu. caranya, buka terminal laragon yang sudah ada di folder backend, jalankan perintah
```bat
php -S 0.0.0.0:3000 router.php
```
2. buka localhost:3000 di browser
3. jika menggunakan beberapa komputer, buka alamat ip_computer_server:3000 menggunakan browser di komputer lain , contoh 192.168.1.1:3000 . Jika alamat ip_computer_server berubah, harap untuk mengubahnya juga di file .env

(((autostart Laragon & PHP)))

1. autorun PHP. caranya, buka Laragon > Menu > Laragon > Procfile > Procfile. Tambahkan
```bat
Alibrohimiy PHP: autorun php -S 0.0.0.0:3000 router.php PWD=D:\alibrohimiy\backend
```
di baris paling bawah (jika aplikasi tersimpan di D:\) sesuaikan dengan direktori aplikasi

2. autorun Laragon. caranya, buka Laragon > Menu > Preference . Pada tab general, ceklis run laragon when windows starts, run minimized, start all automatically

3. pastikan Laragon di startup app di task manager aktif

penjelasan lebih detail, baca PANDUAN-SETUP-KOMPUTER-PONDOK.md

## Versi

Nomor versi ada di [VERSION](VERSION). Lihat [CHANGELOG.md](CHANGELOG.md) untuk rincian perubahan dan [PATCHNOTES.md](PATCHNOTES.md) untuk ringkasan bergambar.
