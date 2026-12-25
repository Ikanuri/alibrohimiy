# Aturan untuk sesi Claude

## Versi (SemVer)

- Nomor versi ada di berkas `VERSION` (format `MAJOR.MINOR.PATCH`). Itu satu-satunya sumber.
- **Jangan menaikkan versi kecuali diminta secara eksplisit.**
- Setiap selesai membuat perubahan, **tanyakan** apakah versinya perlu dinaikkan, dan sarankan jenisnya (major, minor, atau patch).
- Selama belum dinaikkan, catat perubahan di bagian `## [Belum dirilis]` pada `CHANGELOG.md`. Buat bagian itu kalau belum ada.
- Saat versi dinaikkan: ubah `VERSION`, ganti judul "Belum dirilis" menjadi nomor versi dan tanggal, lalu tambahkan catatan di `PATCHNOTES.md` dengan screenshot (kepadatan 2×, data contoh, hanya halaman yang lulus uji Playwright) di `docs/patchnotes/<versi>/`.

## Commit

- Jangan sertakan baris `Claude-Session` di pesan commit.

## Branch PR ke pemilik source

Branch `pr-source` khusus untuk pull request ke `XFile126/alibrohimiy`.

- **Jangan ikutkan** ke branch ini:
  1. `PATCHNOTES.md` beserta folder `docs/`
  2. `CLAUDE.md`
  3. `PLAN.md`
  4. `handoff.md`
- Hapus juga tautan ke berkas-berkas itu di berkas lain (sekarang ada di `README.md`).
- **Jangan merge** branch kerja atau `main` fork ke `pr-source`, karena berkas dan riwayatnya akan ikut. Salin isi berkasnya, lalu buat commit baru.
- Pangkalnya `main` milik pemilik source.
- Perbarui `pr-source` hanya kalau diminta.
