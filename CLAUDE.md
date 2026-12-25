# Aturan untuk sesi Claude

## Versi (SemVer)

- Nomor versi ada di berkas `VERSION` (format `MAJOR.MINOR.PATCH`). Itu satu-satunya sumber.
- **Jangan menaikkan versi kecuali diminta secara eksplisit.**
- Setiap selesai membuat perubahan, **tanyakan** apakah versinya perlu dinaikkan, dan sarankan jenisnya (major, minor, atau patch).
- Selama belum dinaikkan, catat perubahan di bagian `## [Belum dirilis]` pada `CHANGELOG.md`. Buat bagian itu kalau belum ada.
- Saat versi dinaikkan: ubah `VERSION`, ganti judul "Belum dirilis" menjadi nomor versi dan tanggal, lalu tambahkan catatan di `PATCHNOTES.md` dengan screenshot (kepadatan 2×, data contoh, hanya halaman yang lulus uji Playwright) di `docs/patchnotes/<versi>/`.

## Commit

- Jangan sertakan baris `Claude-Session` di pesan commit.
