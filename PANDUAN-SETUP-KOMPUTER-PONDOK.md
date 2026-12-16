# Panduan Setup Aplikasi di Komputer Pondok

Panduan ini untuk menjalankan aplikasi di komputer pondok. Node.js menjalankan aplikasi web/API, sedangkan Docker menjalankan PostgreSQL. Perangkat lain di jaringan mengakses aplikasi melalui port `3000`; mereka tidak perlu mengakses database.

## 1. Persiapan

Pasang:

- Node.js versi 20 atau lebih baru.
- Docker Desktop.

Buka PowerShell, lalu masuk ke folder backend proyek:

```powershell
cd D:\akode\alibrohimiy\backend
```

Jika belum ada, buat file konfigurasi lokal dari contoh:

```powershell
Copy-Item .env.example .env
```

Buka [`backend/.env`](./backend/.env) dan atur nilai berikut:

```env
HOST=0.0.0.0
PORT=3000
APP_ORIGIN=http://localhost:3000,http://IP-KOMPUTER-PONDOK:3000
POSTGRES_PASSWORD=GANTI_DENGAN_KATA_SANDI_UNIK
DATABASE_URL=postgres://alibrohimiy:GANTI_DENGAN_KATA_SANDI_UNIK@127.0.0.1:5432/alibrohimiy
```

Ganti `IP-KOMPUTER-PONDOK` dengan IPv4 komputer yang dipakai di jaringan lokal. Nilai kata sandi pada `POSTGRES_PASSWORD` dan `DATABASE_URL` harus sama. Jika kata sandi berisi karakter khusus URL, lakukan percent-encoding pada bagian kata sandi di `DATABASE_URL`. Jangan membagikan file `.env` atau memasukkannya ke Git.

## 2. Nyalakan database dan siapkan aplikasi

Pastikan Docker Desktop sedang berjalan. Dari PowerShell yang berada di folder `backend`, jalankan:

```powershell
docker compose up -d
npm install
npm run migrate
```

`docker compose up -d` menyalakan PostgreSQL di komputer tersebut. Konfigurasi [`backend/docker-compose.yml`](./backend/docker-compose.yml) sudah mengikat port PostgreSQL ke `127.0.0.1`, sehingga tidak perlu membuka port database untuk perangkat lain.

## 3. Buat akun super admin pertama

Pilih email dan kata sandi unik. Kata sandi harus sepanjang **16–72 byte UTF-8**. Jalankan di PowerShell yang sama:

```powershell
$env:BOOTSTRAP_ADMIN_EMAIL = "admin@pondok.local"
$env:BOOTSTRAP_ADMIN_PASSWORD = "GANTI_DENGAN_KATA_SANDI_KUAT_MINIMAL_16_KARAKTER"
$env:BOOTSTRAP_ADMIN_NAME = "Admin Pondok"
npm run bootstrap:admin
Remove-Item Env:BOOTSTRAP_ADMIN_EMAIL
Remove-Item Env:BOOTSTRAP_ADMIN_PASSWORD
Remove-Item Env:BOOTSTRAP_ADMIN_NAME
```

Perintah bootstrap hanya membuat super admin jika belum ada. Tidak ada akun atau kata sandi bawaan. Simpan kata sandi admin di tempat yang aman.

## 4. Jalankan aplikasi

Di folder `backend`, jalankan:

```powershell
npm start
```

Biarkan jendela PowerShell tersebut tetap terbuka saat aplikasi digunakan. Di komputer pondok, buka <http://localhost:3000> dan masuk menggunakan akun admin yang dibuat tadi. Endpoint pemeriksaan server tersedia di <http://localhost:3000/health>.

## 5. Akses dari komputer atau HP lain

1. Hubungkan perangkat ke Wi-Fi/LAN yang sama dengan komputer pondok.
2. Di komputer pondok, jalankan `ipconfig` di PowerShell.
3. Cari **IPv4 Address** pada adaptor jaringan yang sedang aktif (Wi-Fi atau Ethernet).
4. Pastikan IP tersebut dicantumkan di `APP_ORIGIN` dalam [`backend/.env`](./backend/.env), misalnya:

   ```env
   APP_ORIGIN=http://localhost:3000,http://192.168.1.12:3000
   ```

5. Dari HP atau komputer lain, buka alamat yang sama dengan IP itu, misalnya <http://192.168.1.12:3000>.
6. Jika tidak terbuka, izinkan koneksi masuk **TCP port 3000** pada Windows Firewall untuk jaringan privat. Jangan membuka port PostgreSQL `5432` ke jaringan.

Jika `backend/.env` diubah, hentikan server dengan `Ctrl+C`, lalu jalankan kembali `npm start`. Jika alamat IP komputer berubah, perbarui `APP_ORIGIN` dan alamat yang dibuka di perangkat lain.

## Catatan penggunaan

- Komputer pondok harus tetap menyala, Docker Desktop harus berjalan, dan proses `npm start` harus tetap aktif.
- Perangkat lain hanya mengakses aplikasi melalui port `3000`; database tetap di komputer pondok.
- Untuk akses di luar jaringan pondok atau penggunaan data produksi, perlu deployment yang aman (misalnya server dengan HTTPS), pengelolaan rahasia, dan backup terjadwal. Panduan ini hanya untuk jaringan lokal yang sama.
