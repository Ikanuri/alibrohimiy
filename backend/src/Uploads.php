<?php

declare(strict_types=1);

namespace App;

/** Gambar unggahan (template kartu, kop surat, foto santri), disimpan di luar folder publik. */
final class Uploads
{
    private const EXTENSIONS = [IMAGETYPE_JPEG => 'jpg', IMAGETYPE_PNG => 'png'];
    private const MIME = ['jpg' => 'image/jpeg', 'png' => 'image/png'];

    /** Menyimpan $_FILES['file'] dengan nama acak. Berkas lama tidak dihapus agar perubahan bisa dibatalkan. */
    public static function storeImage(string $prefix, int $maxBytes): string
    {
        $file = $_FILES['file'] ?? null;
        $error = is_array($file) ? ($file['error'] ?? UPLOAD_ERR_NO_FILE) : UPLOAD_ERR_NO_FILE;
        $limitMb = round($maxBytes / 1048576, 1);
        if ($error === UPLOAD_ERR_INI_SIZE || $error === UPLOAD_ERR_FORM_SIZE || (is_array($file) && ($file['size'] ?? 0) > $maxBytes)) {
            throw new ApiError(413, "Ukuran gambar melebihi batas {$limitMb} MB.");
        }
        if ($error !== UPLOAD_ERR_OK || !is_uploaded_file($file['tmp_name'])) {
            throw new ApiError(400, 'Gambar tidak dapat diunggah. Pilih berkas lalu coba lagi.');
        }
        // Jenis ditentukan dari isi berkas, bukan dari nama atau ekstensinya.
        $info = @getimagesize($file['tmp_name']);
        $extension = $info === false ? null : (self::EXTENSIONS[$info[2]] ?? null);
        if ($extension === null) {
            throw new ApiError(400, 'Gambar harus berupa JPG atau PNG.');
        }
        if ($info[0] > 8000 || $info[1] > 8000) {
            throw new ApiError(400, 'Dimensi gambar terlalu besar (maksimal 8000 piksel).');
        }
        $directory = self::directory();
        if (!is_dir($directory) && !@mkdir($directory, 0775, true) && !is_dir($directory)) {
            throw new ApiError(500, 'Folder penyimpanan gambar tidak dapat dibuat.');
        }
        $name = $prefix . '-' . Uuid::v4() . '.' . $extension;
        if (!move_uploaded_file($file['tmp_name'], "{$directory}/{$name}")) {
            throw new ApiError(500, 'Gambar tidak dapat disimpan.');
        }
        return $name;
    }

    public static function response(?string $name): array
    {
        if ($name === null || !preg_match('/^[a-z0-9-]+\.(jpg|png)$/', $name, $match)) {
            throw new ApiError(404, 'Gambar tidak ditemukan.');
        }
        $bytes = @file_get_contents(self::directory() . '/' . $name);
        if ($bytes === false) {
            throw new ApiError(404, 'Berkas gambar tidak ditemukan di server.');
        }
        return [
            'status' => 200,
            'raw' => $bytes,
            'headers' => ['Content-Type' => self::MIME[$match[1]], 'Cache-Control' => 'private, max-age=3600'],
        ];
    }

    private static function directory(): string
    {
        return dirname(__DIR__) . '/storage/uploads';
    }
}
