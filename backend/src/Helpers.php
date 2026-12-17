<?php

declare(strict_types=1);

namespace App;

use DateTimeImmutable;
use DateTimeZone;
use PDO;

final class Helpers
{
    public const STUDENT_COLUMNS = [
        'name' => 'name',
        'nik' => 'nik',
        'gender' => 'gender',
        'entryGregorian' => 'entry_gregorian',
        'entryHijri' => 'entry_hijri',
        'birthPlace' => 'birth_place',
        'birthDate' => 'birth_date',
        'provinceCode' => 'province_code',
        'province' => 'province',
        'regencyCode' => 'regency_code',
        'regency' => 'regency',
        'districtCode' => 'district_code',
        'district' => 'district',
        'villageCode' => 'village_code',
        'village' => 'village',
        'hamlet' => 'hamlet',
        'fatherName' => 'father_name',
        'motherName' => 'mother_name',
        'parentContact' => 'parent_contact',
        'classLevel' => 'class_level',
        'classSection' => 'class_section',
        'room' => 'room',
        'departureDate' => 'departure_date',
        'alumniContact' => 'alumni_contact',
        'isDeceased' => 'is_deceased',
        'status' => 'status',
    ];

    public static function assertAcademicYear(mixed $value): string
    {
        if (!Domain::validAcademicYear($value)) {
            throw new ApiError(400, 'Tahun ajaran harus berformat YYYY-YYYY berurutan.');
        }
        return (string) $value;
    }

    public static function assertSemester(mixed $value): int
    {
        if (!is_numeric($value)) {
            throw new ApiError(400, 'Semester harus 1 atau 2.');
        }
        $semester = (int) $value;
        if ((string) $semester !== trim((string) $value) || !in_array($semester, [1, 2], true)) {
            throw new ApiError(400, 'Semester harus 1 atau 2.');
        }
        return $semester;
    }

    public static function assertEnum(mixed $value, array $values, string $label): string
    {
        if (!is_string($value) || !in_array($value, $values, true)) {
            throw new ApiError(400, "{$label} tidak valid.");
        }
        return $value;
    }

    public static function validateEmail(mixed $value): string
    {
        $email = strtolower((string) Domain::cleanText($value, 254, 'Email', false));
        if (!preg_match('/^[^\s@]+@[^\s@]+\.[^\s@]+$/', $email)) {
            throw new ApiError(400, 'Format email tidak valid.');
        }
        return $email;
    }

    public static function validatePassword(mixed $value, string $label = 'Kata sandi'): string
    {
        if (!is_string($value) || mb_strlen($value, 'UTF-8') < 16 || strlen($value) > 72) {
            throw new ApiError(400, "{$label} harus memiliki 16 sampai 72 byte.");
        }
        return $value;
    }

    public static function audit(
        PDO $pdo,
        ?array $auth,
        string $action,
        string $entityType,
        ?string $entityId,
        array $metadata = [],
        ?string $actorId = null
    ): void {
        $resolvedActor = $actorId ?? ($auth !== null ? $auth['user']['id'] : null);
        $jsonMeta = $metadata === [] ? '{}' : json_encode($metadata, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
        Db::query(
            $pdo,
            'INSERT INTO audit_log(actor_id, action, entity_type, entity_id, metadata)
             VALUES (?, ?, ?, ?, ?)',
            [$resolvedActor, $action, $entityType, $entityId !== null ? (string) $entityId : null, $jsonMeta]
        );
    }

    public static function recordResidence(PDO $pdo, string $studentId, array $input, ?string $userId): void
    {
        Db::query(
            $pdo,
            'UPDATE student_residences SET valid_until = CURDATE()
             WHERE student_id = ? AND valid_until IS NULL',
            [$studentId]
        );
        Db::query(
            $pdo,
            'INSERT INTO student_residences(
               id, student_id, province_code, province, regency_code, regency,
               district_code, district, village_code, village, hamlet, valid_from, recorded_by
             ) VALUES (?,?,?,?,?,?,?,?,?,?,?,CURDATE(),?)',
            [
                Uuid::v4(),
                $studentId,
                $input['provinceCode'],
                $input['province'],
                $input['regencyCode'],
                $input['regency'],
                $input['districtCode'],
                $input['district'],
                $input['villageCode'],
                $input['village'],
                $input['hamlet'],
                $userId,
            ]
        );
    }

    public static function snapshotExamParticipants(PDO $pdo, string $examId, string $classLevel, string $classSection): void
    {
        Db::query(
            $pdo,
            'INSERT INTO exam_participants(
               exam_id, student_id, student_nis_snapshot, student_name_snapshot,
               class_level_snapshot, class_section_snapshot
             )
             SELECT ?, student.id, student.nis, student.name, student.class_level,
                    COALESCE(student.class_section, \'\')
             FROM exams AS exam
             JOIN students AS student ON 1 = 1
             WHERE exam.id = ? AND student.status = \'santri\' AND student.class_level = ?
               AND (? = \'\' OR COALESCE(student.class_section, \'\') = ?)
               AND NOT EXISTS (
                 SELECT 1 FROM student_promotions promotion
                 WHERE promotion.student_id = student.id
                   AND promotion.academic_year = exam.academic_year
                   AND promotion.semester = exam.semester
                   AND promotion.to_class = ? AND promotion.to_section = ?
               )
             ON DUPLICATE KEY UPDATE exam_id = exam_id',
            [$examId, $examId, $classLevel, $classSection, $classSection, $classLevel, $classSection]
        );
    }

    public static function formatTimestamp(?string $value): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }
        $dt = DateTimeImmutable::createFromFormat('Y-m-d H:i:s.u', $value, new DateTimeZone('UTC'))
            ?: DateTimeImmutable::createFromFormat('Y-m-d H:i:s', $value, new DateTimeZone('UTC'));
        if ($dt === false) {
            return $value;
        }
        return $dt->format('Y-m-d\TH:i:s.v\Z');
    }

    public static function normalizeStudent(array $row): array
    {
        if (array_key_exists('is_deceased', $row)) {
            $row['is_deceased'] = (bool) $row['is_deceased'];
        }
        foreach (['family_card_verified_at', 'created_at', 'updated_at'] as $ts) {
            if (array_key_exists($ts, $row)) {
                $row[$ts] = self::formatTimestamp($row[$ts]);
            }
        }
        return $row;
    }

    public static function normalizeUser(array $row): array
    {
        if (array_key_exists('is_active', $row)) {
            $row['is_active'] = (bool) $row['is_active'];
        }
        foreach (['locked_until', 'password_changed_at', 'created_at', 'updated_at'] as $ts) {
            if (array_key_exists($ts, $row)) {
                $row[$ts] = self::formatTimestamp($row[$ts]);
            }
        }
        return $row;
    }

    public static function normalizeClassGroup(array $row): array
    {
        if (array_key_exists('is_active', $row)) {
            $row['is_active'] = (bool) $row['is_active'];
        }
        if (array_key_exists('created_at', $row)) {
            $row['created_at'] = self::formatTimestamp($row['created_at']);
        }
        return $row;
    }

    public static function normalizeClassLevel(array $row): array
    {
        if (array_key_exists('sort_order', $row)) {
            $row['sort_order'] = (int) $row['sort_order'];
        }
        if (array_key_exists('is_active', $row)) {
            $row['is_active'] = (bool) $row['is_active'];
        }
        if (array_key_exists('created_at', $row)) {
            $row['created_at'] = self::formatTimestamp($row['created_at']);
        }
        return $row;
    }

    public static function normalizeRoom(array $row): array
    {
        if (array_key_exists('is_active', $row)) {
            $row['is_active'] = (bool) $row['is_active'];
        }
        if (array_key_exists('created_at', $row)) {
            $row['created_at'] = self::formatTimestamp($row['created_at']);
        }
        return $row;
    }

    public static function normalizeExam(array $row): array
    {
        if (array_key_exists('semester', $row)) {
            $row['semester'] = (int) $row['semester'];
        }
        if (array_key_exists('is_scheduled', $row)) {
            $row['is_scheduled'] = (bool) $row['is_scheduled'];
        }
        foreach (['created_at', 'updated_at'] as $ts) {
            if (array_key_exists($ts, $row)) {
                $row[$ts] = self::formatTimestamp($row[$ts]);
            }
        }
        return $row;
    }

    public static function normalizeWeight(array $row): array
    {
        unset($row['class_level_key']);
        if (array_key_exists('core_percent', $row)) {
            $row['core_percent'] = (int) $row['core_percent'];
        }
        if (array_key_exists('non_core_percent', $row)) {
            $row['non_core_percent'] = (int) $row['non_core_percent'];
        }
        if (array_key_exists('updated_at', $row)) {
            $row['updated_at'] = self::formatTimestamp($row['updated_at']);
        }
        return $row;
    }

    public static function normalizeFee(array $row): array
    {
        if (array_key_exists('is_active', $row)) {
            $row['is_active'] = (bool) $row['is_active'];
        }
        if (array_key_exists('sibling_discount_eligible', $row)) {
            $row['sibling_discount_eligible'] = (bool) $row['sibling_discount_eligible'];
        }
        if (array_key_exists('sibling_discount_percent', $row)) {
            $row['sibling_discount_percent'] = (int) $row['sibling_discount_percent'];
        }
        foreach (['created_at', 'updated_at'] as $ts) {
            if (array_key_exists($ts, $row)) {
                $row[$ts] = self::formatTimestamp($row[$ts]);
            }
        }
        return $row;
    }

    public static function normalizeCharge(array $row): array
    {
        if (array_key_exists('sibling_discount_percent', $row)) {
            $row['sibling_discount_percent'] = (int) $row['sibling_discount_percent'];
        }
        if (array_key_exists('manual_override', $row)) {
            $row['manual_override'] = (bool) $row['manual_override'];
        }
        if (array_key_exists('created_at', $row)) {
            $row['created_at'] = self::formatTimestamp($row['created_at']);
        }
        return $row;
    }

    public static function normalizeTimestampFields(array $row, array $fields): array
    {
        foreach ($fields as $field) {
            if (array_key_exists($field, $row)) {
                $row[$field] = self::formatTimestamp($row[$field]);
            }
        }
        return $row;
    }

    public static function normalizeAuditEvent(array $row): array
    {
        $row['id'] = (int) $row['id'];
        if (isset($row['metadata']) && is_string($row['metadata'])) {
            $decoded = json_decode($row['metadata'], true);
            $row['metadata'] = is_array($decoded) ? ($decoded === [] ? (object) [] : $decoded) : (object) [];
        }
        if (array_key_exists('created_at', $row)) {
            $row['created_at'] = self::formatTimestamp($row['created_at']);
        }
        return $row;
    }

    public static function isoToDmy(?string $value): string
    {
        if ($value === null || $value === '') {
            return '';
        }
        $v = substr($value, 0, 10);
        if (preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $v, $m)) {
            return "{$m[3]}/{$m[2]}/{$m[1]}";
        }
        return '';
    }

    public static function dmyToIso(mixed $value, bool $date1904 = false): string
    {
        if (is_int($value) || is_float($value)) {
            $num = (float) $value;
            if (is_finite($num) && $num > 0) {
                $days = (int) floor($num);
                if ($date1904) {
                    $base = new DateTimeImmutable('1904-01-01', new DateTimeZone('UTC'));
                    return $base->modify("+{$days} days")->format('Y-m-d');
                }
                // Excel 1900 leap-year bug adjustment (serial >= 60)
                if ($days >= 60) {
                    $days -= 1;
                }
                $base = new DateTimeImmutable('1899-12-31', new DateTimeZone('UTC'));
                return $base->modify("+{$days} days")->format('Y-m-d');
            }
            return '';
        }
        $s = trim((string) ($value ?? ''));
        if ($s === '') {
            return '';
        }
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $s)) {
            return $s;
        }
        if (preg_match('/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/', $s, $m)) {
            return sprintf('%s-%02d-%02d', $m[3], (int) $m[2], (int) $m[1]);
        }
        return '';
    }

    public static function gregorianIsoToHijriIso(string $isoDate): string
    {
        if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $isoDate, $m)) {
            return '';
        }
        if (class_exists(\IntlDateFormatter::class)) {
            $fmt = new \IntlDateFormatter(
                'en@calendar=islamic-umalqura',
                \IntlDateFormatter::SHORT,
                \IntlDateFormatter::NONE,
                'UTC',
                \IntlDateFormatter::TRADITIONAL,
                'yyyy-MM-dd'
            );
            $ts = strtotime("{$isoDate}T00:00:00Z");
            if ($ts !== false) {
                $formatted = $fmt->format($ts);
                if (is_string($formatted) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $formatted)) {
                    return $formatted;
                }
            }
        }
        // Fallback: arithmetic Kuwaiti/tabular Islamic calendar algorithm (pure PHP, no ext-calendar needed)
        $y = (int) $m[1];
        $mo = (int) $m[2];
        $d = (int) $m[3];
        $a = intdiv(14 - $mo, 12);
        $yy = $y + 4800 - $a;
        $mm = $mo + 12 * $a - 3;
        $jd = $d + intdiv(153 * $mm + 2, 5) + 365 * $yy + intdiv($yy, 4) - intdiv($yy, 100) + intdiv($yy, 400) - 32045;
        $l = $jd - 1948440 + 10632;
        $n = (int) floor(($l - 1) / 10631);
        $l = $l - 10631 * $n + 354;
        $j = ((int) floor((10985 - $l) / 5316)) * ((int) floor((50 * $l) / 17719))
            + ((int) floor($l / 5670)) * ((int) floor((43 * $l) / 15238));
        $l = $l - ((int) floor((30 - $j) / 15)) * ((int) floor((17719 * $j) / 50))
            - ((int) floor($j / 16)) * ((int) floor((15238 * $j) / 43)) + 29;
        $hMonth = (int) floor((24 * $l) / 709);
        $hDay = $l - (int) floor((709 * $hMonth) / 24);
        $hYear = 30 * $n + $j - 30;
        return sprintf('%04d-%02d-%02d', $hYear, $hMonth, $hDay);
    }

    public static function getClientIp(): string
    {
        if (Env::get('TRUST_PROXY') === 'true' && !empty($_SERVER['HTTP_X_FORWARDED_FOR'])) {
            $parts = explode(',', (string) $_SERVER['HTTP_X_FORWARDED_FOR']);
            $candidate = trim($parts[0]);
            if ($candidate !== '') {
                return $candidate;
            }
        }
        return (string) ($_SERVER['REMOTE_ADDR'] ?? '127.0.0.1');
    }

    public static function validateRegionPath(string $cacheKey, string $upstreamUrl): array
    {
        $cacheDir = dirname(__DIR__) . '/storage/cache/regions';
        if (!is_dir($cacheDir)) {
            @mkdir($cacheDir, 0775, true);
        }
        $cacheFile = $cacheDir . '/' . sha1($cacheKey) . '.json';
        $ttl = 7 * 24 * 60 * 60;

        if (is_file($cacheFile)) {
            $mtime = filemtime($cacheFile);
            if ($mtime !== false && (time() - $mtime) < $ttl) {
                $cached = @file_get_contents($cacheFile);
                $decoded = is_string($cached) ? json_decode($cached, true) : null;
                if (is_array($decoded) && isset($decoded['data']) && is_array($decoded['data'])) {
                    return $decoded;
                }
            }
        }

        $body = null;
        $errMsg = 'Tidak dapat terhubung';
        if (function_exists('curl_init')) {
            $ch = curl_init($upstreamUrl);
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => 10,
                CURLOPT_HTTPHEADER => ['Accept: application/json'],
            ]);
            $res = curl_exec($ch);
            $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $curlErr = curl_error($ch);
            curl_close($ch);
            if (is_string($res) && $code >= 200 && $code < 300) {
                $body = $res;
            } else {
                $errMsg = $curlErr !== '' ? $curlErr : "HTTP {$code}";
            }
        } else {
            $ctx = stream_context_create([
                'http' => [
                    'method' => 'GET',
                    'header' => "Accept: application/json\r\n",
                    'timeout' => 10,
                    'ignore_errors' => true,
                ],
            ]);
            $res = @file_get_contents($upstreamUrl, false, $ctx);
            if (is_string($res)) {
                $body = $res;
            }
        }

        if (is_string($body)) {
            $decoded = json_decode($body, true);
            if (is_array($decoded) && isset($decoded['data']) && is_array($decoded['data'])) {
                @file_put_contents($cacheFile, $body);
                return $decoded;
            }
            $errMsg = 'Format data wilayah tidak valid.';
        }

        if (is_file($cacheFile)) {
            $cached = @file_get_contents($cacheFile);
            $decoded = is_string($cached) ? json_decode($cached, true) : null;
            if (is_array($decoded) && isset($decoded['data']) && is_array($decoded['data'])) {
                return $decoded;
            }
        }

        throw new ApiError(502, "Gagal memuat daftar wilayah dari wilayah.id ({$errMsg}).");
    }
}
