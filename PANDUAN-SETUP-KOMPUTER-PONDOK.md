# Panduan Setup Aplikasi di Komputer Pondok (Laragon)

Panduan ini disusun khusus untuk menjalankan aplikasi di komputer pondok menggunakan **Laragon** (PHP + MySQL bawaan Laragon, tanpa Docker). Perangkat lain di jaringan lokal mengakses aplikasi melalui port `3000`; mereka tidak perlu mengakses database.

## 1. Persiapan Laragon

1. Pasang dan buka **Laragon** (pastikan menggunakan versi PHP **8.1 atau lebih baru**).
2. Aktifkan ekstensi PHP yang dibutuhkan melalui menu Laragon:
   **Klik kanan tray/jendela Laragon → PHP → Extensions**, lalu pastikan ekstensi berikut tercentang:
   - `pdo_mysql`
   - `mbstring`
   - `zip`
   - `curl`
   - `intl` *(disarankan untuk konversi tanggal Hijriah saat import Excel)*
3. Klik **Start All** di Laragon untuk menyalakan MySQL.

## 2. Buat database di MySQL Laragon

Pada langkah ini terminal **tidak harus** diarahkan ke folder proyek; yang penting **MySQL di Laragon sudah menyala** (sudah klik **Start All**). Pilih salah satu cara berikut:

- **Cara A — Lewat tombol Database di Laragon (Paling mudah, tanpa perintah terminal):**
  1. Di jendela Laragon, klik tombol **Database** (biasanya membuka **HeidiSQL** atau **phpMyAdmin**).
  2. Klik **Open** (dengan user `root`, password kosong).
  3. Klik kanan area daftar database di sebelah kiri → **Create new** → **Database** (atau menu **Databases** di phpMyAdmin).
  4. Isi nama database: `alibrohimiy`, pilih collation `utf8mb4_unicode_ci`, lalu klik **OK / Create**.

- **Cara B — Lewat tombol Terminal di Laragon:**
  1. Klik tombol **Terminal** di jendela Laragon (jangan PowerShell biasa jika `mysql` belum terdaftar di PATH Windows).
  2. Jalankan perintah berikut:

     ```bat
     mysql -u root -e "CREATE DATABASE IF NOT EXISTS alibrohimiy CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
     ```

  *(Jika MySQL Laragon Anda memakai password untuk user `root`, tambahkan `-p` setelah `root`.)*

## 3. Arahkan terminal ke folder `backend` dan atur `.env`

Mulai langkah ini sampai selesai, terminal **harus berada di dalam folder `backend`** (`D:\akode\alibrohimiy-php\backend`).

Di **Terminal Laragon (Cmder/CMD)**, gunakan `/d` agar langsung pindah dari drive `C:` ke `D:`:

```bat
cd /d D:\akode\alibrohimiy-php\backend
```

*(Jika memakai PowerShell, cukup `cd D:\akode\alibrohimiy-php\backend`.)*

Salin file contoh menjadi `.env`:

```bat
copy .env.example .env
```

*(Di PowerShell gunakan `Copy-Item .env.example .env`.)*

Buka [`backend/.env`](./backend/.env) dan sesuaikan nilainya (pengaturan bawaan Laragon memakai user `root` tanpa kata sandi):

```env
APP_ENV=development
HOST=0.0.0.0
PORT=3000
APP_ORIGIN=http://localhost:3000,http://IP-KOMPUTER-PONDOK:3000

DB_HOST=127.0.0.1
DB_PORT=3306
DB_NAME=alibrohimiy
DB_USER=root
DB_PASSWORD=
```

Ganti `IP-KOMPUTER-PONDOK` dengan IPv4 komputer pondok di jaringan lokal (cek di cmd, jalankan ipconfig). Jangan membagikan file `.env` atau memasukkannya ke Git.

## 4. Buat tabel database (Migrasi)

Di Terminal Laragon yang berada di folder `backend`, jalankan:

```powershell
php bin/migrate.php
```

Jika berhasil, akan muncul keterangan `Applied migration 001_initial_schema.sql` dan `Applied migration 002_seed_standard_classes.sql`.

## 5. Buat akun super admin pertama

Pilih email dan kata sandi unik sepanjang **16–72 byte UTF-8**.

Jika memakai **Terminal bawaan Laragon (Cmder / Command Prompt)**:

```bat
set BOOTSTRAP_ADMIN_EMAIL=admin@pondok.local
set BOOTSTRAP_ADMIN_PASSWORD=GANTI_DENGAN_KATA_SANDI_KUAT_MINIMAL_16_KARAKTER
set BOOTSTRAP_ADMIN_NAME=Admin Pondok
php bin/bootstrap-admin.php
set BOOTSTRAP_ADMIN_EMAIL=
set BOOTSTRAP_ADMIN_PASSWORD=
set BOOTSTRAP_ADMIN_NAME=
```

Jika memakai **PowerShell**:

```powershell
$env:BOOTSTRAP_ADMIN_EMAIL = "admin@pondok.local"
$env:BOOTSTRAP_ADMIN_PASSWORD = "GANTI_DENGAN_KATA_SANDI_KUAT_MINIMAL_16_KARAKTER"
$env:BOOTSTRAP_ADMIN_NAME = "Admin Pondok"
php bin/bootstrap-admin.php
Remove-Item Env:BOOTSTRAP_ADMIN_EMAIL
Remove-Item Env:BOOTSTRAP_ADMIN_PASSWORD
Remove-Item Env:BOOTSTRAP_ADMIN_NAME
```

Perintah bootstrap hanya membuat super admin jika belum ada. Tidak ada akun atau kata sandi bawaan. Simpan kata sandi admin di tempat yang aman.

## 6. Jalankan aplikasi

Di folder `backend` pada Terminal Laragon, jalankan:

```powershell
php -S 0.0.0.0:3000 router.php
```

Biarkan jendela terminal tersebut tetap terbuka selama aplikasi digunakan. Di komputer pondok, buka <http://localhost:3000> dan masuk menggunakan akun super admin yang dibuat tadi. Endpoint pemeriksaan server tersedia di <http://localhost:3000/health>.

> **Opsional (lewat Apache/Nginx Laragon):** Jika ingin memakai Virtual Host Apache bawaan Laragon (tanpa menjalankan `php -S`), arahkan `DocumentRoot` Virtual Host ke `D:\akode\alibrohimiy-php\backend\public` dan cantumkan domain/IP Virtual Host tersebut di `APP_ORIGIN` dalam `backend/.env`.

## 7. Autorun PHP melalui Procfile Laragon

Agar server PHP dijalankan oleh Laragon saat autorun, tambahkan konfigurasi berikut pada **Procfile** Laragon (melalui pengaturan Procfile di menu Laragon):

```text
Alibrohimiy PHP: autorun php -S 0.0.0.0:3000 router.php PWD=D:\akode\alibrohimiy-php\backend
```

Simpan perubahan, lalu aktifkan/refresh autorun Procfile di Laragon. Baris `PWD` mengarahkan proses ke folder `backend`, sehingga `router.php` ditemukan. Server dapat diakses di <http://localhost:3000>; endpoint pemeriksaan tersedia di <http://localhost:3000/health>.

### Jalankan Laragon otomatis saat masuk Windows

Procfile menjalankan PHP setelah Laragon dibuka. Untuk membuka Laragon otomatis:

1. Periksa **Task Manager > Startup apps**. Jika Laragon ada, aktifkan statusnya.
2. Jika Laragon tidak ada di daftar, tekan `Win+R`, ketik `shell:startup`, lalu Enter.
3. Buat shortcut baru di folder Startup tersebut yang menunjuk ke `laragon.exe` (biasanya berada di `C:\laragon\laragon.exe`; sesuaikan dengan lokasi instalasi). Jangan masukkan perintah PHP ke shortcut ini.
4. Pastikan Laragon menjalankan layanan yang diperlukan saat mulai (MySQL, melalui opsi **Start All automatically** bila tersedia). Setelah Laragon terbuka, autorun Procfile akan menjalankan **Alibrohimiy PHP**.


Jika port `3000` sudah dipakai, hentikan proses server yang lama sebelum autorun. Untuk menghentikan server, gunakan kontrol proses Laragon atau hentikan proses `Alibrohimiy PHP` dari Laragon. Komputer harus tetap menyala dan tidak tidur agar aplikasi dapat diakses perangkat lain.
## 8. Akses dari komputer atau HP lain

1. Hubungkan perangkat ke Wi-Fi/LAN yang sama dengan komputer pondok.
2. Di komputer pondok, jalankan `ipconfig` di Terminal Laragon / PowerShell.
3. Cari **IPv4 Address** pada adaptor jaringan yang aktif (Wi-Fi atau Ethernet).
4. Pastikan IP tersebut dicantumkan di `APP_ORIGIN` dalam [`backend/.env`](./backend/.env), misalnya:

   ```env
   APP_ORIGIN=http://localhost:3000,http://192.168.1.12:3000
   ```

5. Dari HP atau komputer lain, buka alamat yang sama dengan IP tersebut, misalnya <http://192.168.1.12:3000>.
6. Jika tidak terbuka, izinkan koneksi masuk **TCP port 3000** pada Windows Firewall untuk jaringan privat. Jangan membuka port MySQL `3306` ke jaringan.

Jika `backend/.env` diubah, hentikan server dengan `Ctrl+C`, lalu jalankan kembali `php -S 0.0.0.0:3000 router.php`. Jika alamat IP komputer berubah, perbarui `APP_ORIGIN` dan alamat yang dibuka di perangkat lain.

## Catatan penggunaan & backup

- Komputer pondok harus tetap menyala, **MySQL di Laragon** harus dalam keadaan berjalan (**Start All**), dan proses `php -S 0.0.0.0:3000 router.php` harus tetap aktif.
- Perangkat lain hanya mengakses aplikasi melalui port `3000`; database tetap aman di komputer pondok.
- Lakukan backup database berkala melalui Terminal Laragon menggunakan `mysqldump`:

  ```powershell
  mysqldump -u root alibrohimiy > backup-alibrohimiy.sql
  ```

  Salin juga folder `backend/storage/uploads`, karena foto santri, latar kartu, dan kop surat disimpan di sana.

- Untuk akses dari luar jaringan pondok atau penggunaan produksi terbuka, gunakan HTTPS, kata sandi database khusus (bukan `root` kosong), serta `COOKIE_SECURE=true` di `.env`.
