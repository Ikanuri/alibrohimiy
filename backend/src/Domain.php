<?php

declare(strict_types=1);

namespace App;

use PDO;

final class Domain
{
    public const ROLES = ['superadmin', 'secretary', 'education', 'finance', 'alumni'];
    public const STUDENT_STATUSES = ['santri', 'alumni'];
    public const GENDERS = ['male', 'female'];
    public const FAN_CATEGORIES = ['pokok', 'non-pokok'];

    public static function requireValue(mixed $value, string $label): string
    {
        if (!is_string($value) || trim($value) === '') {
            throw new ApiError(400, "{$label} wajib diisi.");
        }
        return trim($value);
    }

    public static function validateIsoDate(
        mixed $value,
        string $label,
        bool $optional = false,
        bool $hijri = false
    ): ?string {
        if ($optional && ($value === null || $value === '')) {
            return null;
        }
        $date = self::requireValue($value, $label);
        if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $date, $match)) {
            throw new ApiError(400, "{$label} harus memakai format YYYY-MM-DD.");
        }
        [, $yearText, $monthText, $dayText] = $match;
        $year = (int) $yearText;
        $month = (int) $monthText;
        $day = (int) $dayText;

        if ($month < 1 || $month > 12 || $day < 1 || $day > ($hijri ? 30 : 31)) {
            throw new ApiError(400, "{$label} tidak valid.");
        }
        if (!$hijri && !checkdate($month, $day, $year)) {
            throw new ApiError(400, "{$label} tidak valid.");
        }
        return "{$yearText}-{$monthText}-{$dayText}";
    }

    public static function validAcademicYear(mixed $value): bool
    {
        if (!is_string($value)) {
            return false;
        }
        if (!preg_match('/^(\d{4})-(\d{4})$/', $value, $match)) {
            return false;
        }
        return (int) $match[2] === (int) $match[1] + 1;
    }

    public static function parseExistingOrdinal(?string $nis, string $year, string $gender): int
    {
        $value = (string) ($nis ?? '');
        if (!str_starts_with($value, $year)) {
            return -1;
        }
        $suffix = substr($value, strlen($year));
        $base = $gender === 'male' ? 0 : 1;
        if (strlen($suffix) === 4 && ctype_digit($suffix)) {
            $code = (int) $suffix[0];
            $diff = $code - $base;
            if ($diff >= 0 && $diff % 2 === 0) {
                $block = intdiv($diff, 2);
                $serial = (int) substr($suffix, 1);
                if ($block >= 0 && $block <= 4 && $serial <= 999) {
                    return $block * 1000 + $serial;
                }
            }
        }
        if (strlen($suffix) >= 5 && ctype_digit($suffix) && (int) $suffix[0] === $base) {
            $expandedOrdinal = (int) substr($suffix, 1);
            if ($expandedOrdinal >= 5000) {
                return $expandedOrdinal;
            }
        }
        return -1;
    }

    /** @param list<array{nis?: string|null, gender?: string}> $records */
    public static function lowestAvailableNisOrdinal(array $records, string $year, string $gender): int
    {
        $usedOrdinals = [];
        foreach ($records as $record) {
            if (($record['gender'] ?? null) !== $gender) {
                continue;
            }
            $ordinal = self::parseExistingOrdinal($record['nis'] ?? null, $year, $gender);
            if ($ordinal >= 0) {
                $usedOrdinals[$ordinal] = true;
            }
        }

        $ordinal = 0;
        while (isset($usedOrdinals[$ordinal])) {
            $ordinal++;
        }
        return $ordinal;
    }

    public static function formatNis(string $year, string $gender, int $ordinal): string
    {
        $base = $gender === 'male' ? 0 : 1;
        if ($ordinal < 5000) {
            $code = $base + 2 * intdiv($ordinal, 1000);
            $serial = str_pad((string) ($ordinal % 1000), 3, '0', STR_PAD_LEFT);
            return "{$year}{$code}{$serial}";
        }
        return "{$year}{$base}" . str_pad((string) $ordinal, 4, '0', STR_PAD_LEFT);
    }

    public static function generateNis(PDO $pdo, string $year, string $gender): string
    {
        return Db::withAdvisoryLock($pdo, "alibrohimiy:nis:{$year}:{$gender}", static function () use ($pdo, $year, $gender): string {
            Db::query(
                $pdo,
                'INSERT INTO nis_sequences(entry_hijri_year, gender, next_ordinal)
                 VALUES (?, ?, 0)
                 ON DUPLICATE KEY UPDATE next_ordinal = next_ordinal',
                [$year, $gender]
            );
            $seq = Db::fetchOne(
                $pdo,
                'SELECT next_ordinal FROM nis_sequences WHERE entry_hijri_year = ? AND gender = ? FOR UPDATE',
                [$year, $gender]
            );
            $records = Db::fetchAll(
                $pdo,
                'SELECT nis, gender FROM students WHERE LEFT(nis, 4) = ?
                 UNION ALL
                 SELECT nis, gender FROM nis_history WHERE LEFT(nis, 4) = ?',
                [$year, $year]
            );
            // Santri yang diarsipkan ikut dihitung, sehingga NIS-nya tidak dipakai orang lain.
            // nis_history keeps numbers reserved for other, still-existing students.
            $ordinal = self::lowestAvailableNisOrdinal($records, $year, $gender);
            Db::query(
                $pdo,
                'UPDATE nis_sequences SET next_ordinal = ? WHERE entry_hijri_year = ? AND gender = ?',
                [$ordinal + 1, $year, $gender]
            );
            return self::formatNis($year, $gender, $ordinal);
        });
    }

    public static function cleanText(mixed $value, int $maxLength, string $label, bool $optional = true): ?string
    {
        if ($value === null) {
            if ($optional) {
                return null;
            }
            throw new ApiError(400, "{$label} wajib diisi.");
        }
        if (!is_string($value)) {
            throw new ApiError(400, "{$label} harus berupa teks.");
        }
        $cleaned = trim($value);
        if (!$optional && $cleaned === '') {
            throw new ApiError(400, "{$label} wajib diisi.");
        }
        if (mb_strlen($cleaned, 'UTF-8') > $maxLength) {
            throw new ApiError(400, "{$label} terlalu panjang.");
        }
        return $cleaned === '' ? null : $cleaned;
    }

    /**
     * Kunci wilayah dari namanya, dari kabupaten ke desa. Dipakai karena data impor Excel tidak punya kode wilayah.
     * "Kabupaten Sumenep" dan "Sumenep" dianggap sama; "Kota Malang" tetap berbeda dari "Malang".
     */
    public static function regionKey(?string $regency, ?string $district = null, ?string $village = null): string
    {
        $parts = [];
        foreach ([$regency, $district, $village] as $level => $name) {
            $clean = mb_strtolower(trim((string) preg_replace('/\s+/u', ' ', str_replace('/', ' ', (string) $name))), 'UTF-8');
            if ($level === 0) {
                $clean = (string) preg_replace('/^(kabupaten|kab\.?)\s+/u', '', $clean);
            }
            if ($clean === '') {
                break;
            }
            $parts[] = $clean;
        }
        return implode('/', $parts);
    }

    private static function booleanField(array $body, string $field, string $label): bool
    {
        $value = $body[$field] ?? false;
        if (!is_bool($value)) {
            throw new ApiError(400, "{$label} harus berupa boolean.");
        }
        return $value;
    }

    public static function validateNik(mixed $value): ?string
    {
        $nik = self::cleanText($value, 16, 'NIK', true);
        if ($nik !== null && !preg_match('/^\d{16}$/', $nik)) {
            throw new ApiError(400, 'NIK harus terdiri dari 16 angka atau dikosongkan.');
        }
        return $nik;
    }

    public static function validateStudentInput(mixed $body, bool $creating = false, bool $alumniLimited = false): array
    {
        if (!is_array($body) || array_is_list($body)) {
            throw new ApiError(400, 'Bentuk data santri tidak valid.');
        }

        $isDeceased = array_key_exists('isDeceased', $body) ? $body['isDeceased'] : false;
        if (!is_bool($isDeceased)) {
            throw new ApiError(400, 'Status wafat harus berupa boolean.');
        }

        $status = array_key_exists('status', $body) && $body['status'] !== '' && $body['status'] !== null
            ? $body['status']
            : 'santri';

        $student = [
            'name' => self::cleanText($body['name'] ?? null, 120, 'Nama', false),
            'nik' => self::validateNik($body['nik'] ?? null),
            'gender' => $body['gender'] ?? null,
            'entryGregorian' => self::validateIsoDate($body['entryGregorian'] ?? null, 'Tanggal masuk Masehi'),
            'entryHijri' => self::validateIsoDate($body['entryHijri'] ?? null, 'Tanggal masuk Hijriah', false, true),
            'birthPlace' => self::cleanText($body['birthPlace'] ?? null, 120, 'Tempat lahir'),
            'birthDate' => self::validateIsoDate($body['birthDate'] ?? null, 'Tanggal lahir', true),
            'provinceCode' => self::cleanText($body['provinceCode'] ?? null, 20, 'Kode provinsi'),
            'province' => self::cleanText($body['province'] ?? null, 120, 'Provinsi'),
            'regencyCode' => self::cleanText($body['regencyCode'] ?? null, 20, 'Kode kabupaten/kota'),
            'regency' => self::cleanText($body['regency'] ?? null, 120, 'Kabupaten/kota'),
            'districtCode' => self::cleanText($body['districtCode'] ?? null, 20, 'Kode kecamatan'),
            'district' => self::cleanText($body['district'] ?? null, 120, 'Kecamatan'),
            'villageCode' => self::cleanText($body['villageCode'] ?? null, 20, 'Kode desa/kelurahan'),
            'village' => self::cleanText($body['village'] ?? null, 120, 'Desa/kelurahan'),
            'hamlet' => self::cleanText($body['hamlet'] ?? null, 120, 'Dusun'),
            'fatherName' => self::cleanText($body['fatherName'] ?? null, 120, 'Nama ayah'),
            'motherName' => self::cleanText($body['motherName'] ?? null, 120, 'Nama ibu'),
            'parentContact' => self::cleanText($body['parentContact'] ?? null, 40, 'Kontak orang tua'),
            'classLevel' => self::cleanText($body['classLevel'] ?? null, 80, 'Tingkatan kelas'),
            'classSection' => self::cleanText($body['classSection'] ?? null, 80, 'Rombongan kelas') ?? '',
            'room' => self::cleanText($body['room'] ?? null, 120, 'Kamar'),
            'departureDate' => self::validateIsoDate($body['departureDate'] ?? null, 'Tanggal boyong', true),
            'alumniContact' => self::cleanText($body['alumniContact'] ?? null, 40, 'Kontak alumni'),
            'departureIsEstimate' => self::booleanField($body, 'departureIsEstimate', 'Penanda tanggal boyong perkiraan'),
            'isDeceased' => $isDeceased,
            'currentProvinceCode' => self::cleanText($body['currentProvinceCode'] ?? null, 20, 'Kode provinsi sekarang'),
            'currentProvince' => self::cleanText($body['currentProvince'] ?? null, 120, 'Provinsi sekarang'),
            'currentRegencyCode' => self::cleanText($body['currentRegencyCode'] ?? null, 20, 'Kode kabupaten/kota sekarang'),
            'currentRegency' => self::cleanText($body['currentRegency'] ?? null, 120, 'Kabupaten/kota sekarang'),
            'currentDistrictCode' => self::cleanText($body['currentDistrictCode'] ?? null, 20, 'Kode kecamatan sekarang'),
            'currentDistrict' => self::cleanText($body['currentDistrict'] ?? null, 120, 'Kecamatan sekarang'),
            'currentVillageCode' => self::cleanText($body['currentVillageCode'] ?? null, 20, 'Kode desa/kelurahan sekarang'),
            'currentVillage' => self::cleanText($body['currentVillage'] ?? null, 120, 'Desa/kelurahan sekarang'),
            'currentAddress' => self::cleanText($body['currentAddress'] ?? null, 250, 'Rincian alamat sekarang'),
            'status' => $status,
        ];

        if ($student['departureDate'] === null) {
            $student['departureIsEstimate'] = false;
        }

        if (!in_array($student['gender'], self::GENDERS, true)) {
            throw new ApiError(400, 'Jenis kelamin tidak valid.');
        }
        if (!in_array($student['status'], self::STUDENT_STATUSES, true)) {
            throw new ApiError(400, 'Status santri tidak valid.');
        }

        if (!$creating && $alumniLimited) {
            unset($student['gender'], $student['entryGregorian'], $student['entryHijri'], $student['status']);
        }

        return $student;
    }
}
