<?php

declare(strict_types=1);

namespace App\Routes;

use App\ApiError;
use App\Auth;
use App\Db;
use App\Domain;
use App\Helpers;
use App\Uuid;
use App\XlsxHelper;
use PDO;

final class StudentRoutes
{
    private const EXCEL_COLUMNS = [
        ['key' => 'nis',            'header' => 'No. Induk',          'example' => '(kosong = otomatis)'],
        ['key' => 'nik',            'header' => 'NIK',                'example' => '3529010101000001'],
        ['key' => 'name',           'header' => 'Nama *',             'example' => 'Ahmad Fauzi'],
        ['key' => 'gender',         'header' => 'Jenis Kelamin *',    'example' => 'Putra / Putri'],
        ['key' => 'status',         'header' => 'Status *',           'example' => 'santri / alumni'],
        ['key' => 'entryGregorian', 'header' => 'Tgl Masuk Masehi',   'example' => '15/07/2024'],
        ['key' => 'entryHijri',     'header' => 'Tgl Masuk Hijriah',  'example' => '09/01/1446'],
        ['key' => 'birthPlace',     'header' => 'Tempat Lahir',       'example' => 'Sumenep'],
        ['key' => 'birthDate',      'header' => 'Tgl Lahir',          'example' => '20/05/2010'],
        ['key' => 'fatherName',     'header' => 'Nama Ayah',          'example' => 'Abdullah'],
        ['key' => 'motherName',     'header' => 'Nama Ibu',           'example' => 'Fatimah'],
        ['key' => 'parentContact',  'header' => 'Kontak Ortu',        'example' => '08123456789'],
        ['key' => 'hamlet',         'header' => 'Dusun',              'example' => 'Krajan'],
        ['key' => 'village',        'header' => 'Desa',               'example' => 'Kebonagung'],
        ['key' => 'district',       'header' => 'Kecamatan',          'example' => 'Ambunten'],
        ['key' => 'regency',        'header' => 'Kabupaten',          'example' => 'Sumenep'],
        ['key' => 'province',       'header' => 'Provinsi',           'example' => 'Jawa Timur'],
        ['key' => 'classLevel',     'header' => 'Kelas',              'example' => "Isti'dad"],
        ['key' => 'classSection',   'header' => 'Rombongan',          'example' => 'A'],
        ['key' => 'room',           'header' => 'Kamar',              'example' => 'A1'],
        ['key' => 'departureDate',  'header' => 'Tgl Boyong',         'example' => '01/06/2026'],
        ['key' => 'alumniContact',  'header' => 'Kontak Alumni',      'example' => '08129876543'],
        ['key' => 'isDeceased',     'header' => 'Sudah Wafat',        'example' => 'Wafat / Belum'],
    ];

    public static function register(array &$routes, PDO $pdo): void
    {
        $routes[] = ['GET', '#^/api/students$#', static function (array $req) use ($pdo): array {
            $auth = Auth::requireAuth($req['auth']);
            $query = $req['query'];

            $conditions = [];
            $values = [];
            if ($auth['user']['role'] === 'alumni') {
                $conditions[] = 'status = ?';
                $values[] = 'alumni';
            }
            if (array_key_exists('status', $query)) {
                $conditions[] = 'status = ?';
                $values[] = Helpers::assertEnum($query['status'], Domain::STUDENT_STATUSES, 'Status');
            }
            if (!empty($query['classLevel'])) {
                $conditions[] = 'class_level = ?';
                $values[] = Domain::cleanText((string) $query['classLevel'], 80, 'Kelas');
            }
            if (array_key_exists('classSection', $query)) {
                $conditions[] = 'class_section = ?';
                $values[] = Domain::cleanText((string) $query['classSection'], 80, 'Rombongan kelas') ?? '';
            }
            if (!empty($query['room'])) {
                $conditions[] = 'room = ?';
                $values[] = Domain::cleanText((string) $query['room'], 120, 'Kamar');
            }

            $limit = min(500, max(1, (int) ($query['limit'] ?? 100)));
            $offset = max(0, (int) ($query['offset'] ?? 0));
            $values[] = $limit;
            $values[] = $offset;

            $where = $conditions !== [] ? 'WHERE ' . implode(' AND ', $conditions) : '';
            $columns = in_array($auth['user']['role'], ['superadmin', 'secretary', 'alumni'], true)
                ? '*'
                : 'id, nis, name, status, gender, class_level, class_section, room, updated_at';

            $rows = Db::fetchAll(
                $pdo,
                "SELECT {$columns} FROM students {$where} ORDER BY LOWER(name), nis LIMIT ? OFFSET ?",
                $values
            );

            return [
                'status' => 200,
                'json' => [
                    'students' => array_map([Helpers::class, 'normalizeStudent'], $rows),
                    'limit' => $limit,
                    'offset' => $offset,
                ],
            ];
        }];

        $routes[] = ['GET', '#^/api/dashboard/stats$#', static function (array $req) use ($pdo): array {
            Auth::requireRoles($req['auth'], ['superadmin', 'secretary', 'education', 'finance', 'alumni']);
            $query = $req['query'];

            $status = Helpers::assertEnum($query['status'] ?? 'alumni', ['alumni', 'santri'], 'Status persebaran');
            $level = Helpers::assertEnum($query['level'] ?? 'regency', ['regency', 'district', 'village'], 'Tingkat wilayah');
            $gender = Helpers::assertEnum($query['gender'] ?? 'all', ['all', ...Domain::GENDERS], 'Jenis kelamin');
            $regency = !empty($query['regency']) ? (string) Domain::cleanText((string) $query['regency'], 120, 'Kabupaten') : '';
            $district = !empty($query['district']) ? (string) Domain::cleanText((string) $query['district'], 120, 'Kecamatan') : '';

            if ($level !== 'regency' && $regency === '') {
                throw new ApiError(400, 'Kabupaten wajib dipilih untuk melihat rincian wilayah.');
            }
            if ($level === 'village' && $district === '') {
                throw new ApiError(400, 'Kecamatan wajib dipilih untuk melihat rincian desa.');
            }

            $regionColumn = $level === 'regency' ? 'regency' : ($level === 'district' ? 'district' : 'village');
            $popConds = ['status = ?'];
            $params = [$status];
            if ($gender !== 'all') {
                $popConds[] = 'gender = ?';
                $params[] = $gender;
            }
            if ($level !== 'regency') {
                $popConds[] = 'regency = ?';
                $params[] = $regency;
            }
            if ($level === 'village') {
                $popConds[] = 'district = ?';
                $params[] = $district;
            }

            $conds = [...$popConds, "{$regionColumn} IS NOT NULL", "TRIM({$regionColumn}) <> ''"];
            $groupCols = $level === 'regency' ? 'regency' : ($level === 'district' ? 'regency, district' : 'regency, district, village');

            $summaryRows = Db::fetchAll($pdo, 'SELECT gender, status, COUNT(*) AS count FROM students GROUP BY gender, status');
            $classRows = Db::fetchAll(
                $pdo,
                "SELECT gender, class_level, COUNT(*) AS count FROM students
                 WHERE status = 'santri' AND class_level IS NOT NULL AND TRIM(class_level) <> ''
                 GROUP BY gender, class_level ORDER BY gender, class_level"
            );
            $roomRows = Db::fetchAll(
                $pdo,
                "SELECT gender, room, COUNT(*) AS count FROM students
                 WHERE status = 'santri' AND room IS NOT NULL AND TRIM(room) <> ''
                 GROUP BY gender, room ORDER BY gender, room"
            );
            $regionRows = Db::fetchAll(
                $pdo,
                "SELECT gender, {$regionColumn} AS name, COUNT(*) AS count FROM students
                 WHERE " . implode(' AND ', $conds) . " GROUP BY gender, {$groupCols} ORDER BY gender, {$regionColumn}",
                $params
            );
            $totalRows = Db::fetchAll(
                $pdo,
                'SELECT gender, COUNT(*) AS count FROM students WHERE ' . implode(' AND ', $popConds) . ' GROUP BY gender',
                $params
            );

            $castCount = static function (array $row): array {
                $row['count'] = (int) $row['count'];
                return $row;
            };
            $totalByGender = [];
            foreach ($totalRows as $row) {
                $totalByGender[$row['gender']] = (int) $row['count'];
            }

            return [
                'status' => 200,
                'json' => [
                    'summary' => array_map($castCount, $summaryRows),
                    'classes' => array_map($castCount, $classRows),
                    'rooms' => array_map($castCount, $roomRows),
                    'regions' => array_map(static fn (array $r): array => [
                        'gender' => $r['gender'],
                        'name' => $r['name'],
                        'count' => (int) $r['count'],
                    ], $regionRows),
                    'total' => array_sum($totalByGender),
                    'totalByGender' => $totalByGender === [] ? (object) [] : $totalByGender,
                    'status' => $status,
                    'level' => $level,
                    'regency' => $regency,
                    'district' => $district,
                ],
            ];
        }];

        $routes[] = ['POST', '#^/api/students$#', static function (array $req) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'secretary', 'alumni']);
            $body = $req['body'];

            $isAlumniAdmin = $auth['user']['role'] === 'alumni';
            $input = Domain::validateStudentInput($body, true);
            if ($isAlumniAdmin) {
                $input['status'] = 'alumni';
            }
            $familyCardStatus = !$isAlumniAdmin && array_key_exists('familyCardStatus', $body)
                ? Helpers::assertEnum($body['familyCardStatus'], ['pending', 'verified'], 'Status setor Kartu Keluarga')
                : 'pending';

            $student = Db::transaction($pdo, static function (PDO $db) use ($auth, $input, $familyCardStatus): array {
                $nis = Domain::generateNis($db, substr($input['entryHijri'], 0, 4), $input['gender']);
                $id = Uuid::v4();
                $fields = array_keys(Helpers::STUDENT_COLUMNS);
                $columns = array_values(Helpers::STUDENT_COLUMNS);
                $values = array_map(static fn (string $f): mixed => $input[$f], $fields);
                $placeholders = Db::placeholders(count($values));

                $isVerified = $familyCardStatus === 'verified';
                Db::query(
                    $db,
                    'INSERT INTO students(
                       id, nis, ' . implode(',', $columns) . ', family_card_status,
                       family_card_verified_at, family_card_verified_by, created_by, updated_by
                     ) VALUES (?, ?, ' . $placeholders . ', ?, ' . ($isVerified ? 'NOW(3)' : 'NULL') . ', ?, ?, ?)',
                    [
                        $id,
                        $nis,
                        ...$values,
                        $familyCardStatus,
                        $isVerified ? $auth['user']['id'] : null,
                        $auth['user']['id'],
                        $auth['user']['id'],
                    ]
                );
                $created = Db::fetchOne($db, 'SELECT * FROM students WHERE id = ?', [$id]);
                Helpers::recordResidence($db, $id, $input, $auth['user']['id']);
                Helpers::audit($db, $auth, 'create', 'student', $id, ['status' => $input['status']]);
                return Helpers::normalizeStudent($created);
            });

            return ['status' => 201, 'json' => ['student' => $student]];
        }];

        $routes[] = ['GET', '#^/api/students/import/template$#', static function (array $req): array {
            Auth::requireRoles($req['auth'], ['superadmin', 'secretary']);
            $headers = array_column(self::EXCEL_COLUMNS, 'header');
            $example = array_column(self::EXCEL_COLUMNS, 'example');
            $bytes = XlsxHelper::writeWorkbook('Template', [$headers, $example]);
            return [
                'status' => 200,
                'raw' => $bytes,
                'headers' => [
                    'Content-Disposition' => 'attachment; filename="template-import-santri.xlsx"',
                    'Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                ],
            ];
        }];

        $routes[] = ['GET', '#^/api/students/export$#', static function (array $req) use ($pdo): array {
            Auth::requireRoles($req['auth'], ['superadmin', 'secretary']);
            $rows = Db::fetchAll($pdo, 'SELECT * FROM students ORDER BY LOWER(name), nis');
            $headers = array_column(self::EXCEL_COLUMNS, 'header');
            $sheetRows = [$headers];

            foreach ($rows as $row) {
                $map = [
                    'nis' => $row['nis'] ?? '',
                    'nik' => $row['nik'] ?? '',
                    'name' => $row['name'] ?? '',
                    'gender' => $row['gender'] ?? '',
                    'status' => $row['status'] ?? '',
                    'entryGregorian' => Helpers::isoToDmy($row['entry_gregorian'] ?? null),
                    'entryHijri' => Helpers::isoToDmy($row['entry_hijri'] ?? null),
                    'birthPlace' => $row['birth_place'] ?? '',
                    'birthDate' => Helpers::isoToDmy($row['birth_date'] ?? null),
                    'fatherName' => $row['father_name'] ?? '',
                    'motherName' => $row['mother_name'] ?? '',
                    'parentContact' => $row['parent_contact'] ?? '',
                    'hamlet' => $row['hamlet'] ?? '',
                    'village' => $row['village'] ?? '',
                    'district' => $row['district'] ?? '',
                    'regency' => $row['regency'] ?? '',
                    'province' => $row['province'] ?? '',
                    'classLevel' => $row['class_level'] ?? '',
                    'classSection' => $row['class_section'] ?? '',
                    'room' => $row['room'] ?? '',
                    'departureDate' => Helpers::isoToDmy($row['departure_date'] ?? null),
                    'alumniContact' => $row['alumni_contact'] ?? '',
                    'isDeceased' => ((int) ($row['is_deceased'] ?? 0)) === 1 ? 'true' : 'false',
                ];
                $sheetRows[] = array_map(static fn (array $c): string => (string) ($map[$c['key']] ?? ''), self::EXCEL_COLUMNS);
            }

            $bytes = XlsxHelper::writeWorkbook('Data Santri', $sheetRows);
            $filename = 'data-santri-' . gmdate('Y-m-d') . '.xlsx';
            return [
                'status' => 200,
                'raw' => $bytes,
                'headers' => [
                    'Content-Disposition' => "attachment; filename=\"{$filename}\"",
                    'Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                ],
            ];
        }];

        $routes[] = ['POST', '#^/api/students/import$#', static function (array $req) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'secretary']);

            $file = $_FILES['file'] ?? null;
            if (!is_array($file) || ($file['error'] ?? UPLOAD_ERR_NO_FILE) === UPLOAD_ERR_NO_FILE) {
                $contentLength = (int) ($_SERVER['CONTENT_LENGTH'] ?? 0);
                $postMaxBytes = self::phpIniSizeToBytes((string) ini_get('post_max_size'));
                if ($contentLength > 0 && $postMaxBytes > 0 && $contentLength > $postMaxBytes) {
                    throw new ApiError(413, 'Ukuran unggahan melebihi batas PHP post_max_size (' . ini_get('post_max_size') . '). Naikkan post_max_size dan upload_max_filesize pada konfigurasi PHP, lalu mulai ulang server.');
                }
                throw new ApiError(400, 'File Excel tidak ditemukan dalam permintaan.');
            }
            if (($file['error'] ?? UPLOAD_ERR_OK) === UPLOAD_ERR_INI_SIZE || ($file['error'] ?? UPLOAD_ERR_OK) === UPLOAD_ERR_FORM_SIZE || ($file['size'] ?? 0) > 20 * 1024 * 1024) {
                throw new ApiError(413, 'Ukuran file Excel melebihi batas 20 MB. Pecah data menjadi beberapa file yang lebih kecil lalu impor satu per satu.');
            }
            if (($file['error'] ?? UPLOAD_ERR_OK) !== UPLOAD_ERR_OK || !is_uploaded_file($file['tmp_name'])) {
                throw new ApiError(400, 'File Excel tidak dapat diunggah. Periksa file lalu coba kembali.');
            }

            // Impor memvalidasi dan menyimpan setiap baris beserta riwayat/audit.
            // Beri waktu cukup untuk file besar pada PHP-FPM/Apache.
            if (function_exists('set_time_limit')) {
                @set_time_limit(180);
            }

            $parsed = XlsxHelper::readFirstSheetRows($file['tmp_name'], (string) ($file['name'] ?? ''));
            $rows = $parsed['rows'];
            $date1904 = $parsed['date1904'];

            if ($rows === []) {
                throw new ApiError(400, 'Sheet pertama tidak memiliki data.');
            }
            if (count($rows) > 2000) {
                throw new ApiError(400, 'Maksimal 2.000 baris per sekali import.');
            }

            $headerMap = [];
            foreach (self::EXCEL_COLUMNS as $col) {
                $headerMap[str_replace(' *', '', $col['header'])] = $col['key'];
            }

            $results = [];
            foreach ($rows as $i => $row) {
                $rowNum = $i + 2;
                $body = [];
                foreach ($headerMap as $excelHeader => $jsKey) {
                    $val = $row[$excelHeader] ?? ($row[$excelHeader . ' *'] ?? '');
                    if (in_array($jsKey, ['entryGregorian', 'birthDate', 'departureDate'], true)) {
                        $body[$jsKey] = Helpers::dmyToIso($val, $date1904);
                    } else {
                        $body[$jsKey] = trim((string) $val);
                    }
                }

                $genderVal = mb_strtolower(trim((string) ($body['gender'] ?? '')), 'UTF-8');
                if (in_array($genderVal, ['putra', 'laki-laki', 'laki laki'], true)) {
                    $body['gender'] = 'male';
                } elseif (in_array($genderVal, ['putri', 'perempuan'], true)) {
                    $body['gender'] = 'female';
                }

                foreach (['entryGregorian', 'entryHijri', 'birthDate', 'departureDate'] as $dateKey) {
                    $parsedDate = Helpers::dmyToIso($body[$dateKey] ?? '', $date1904);
                    $body[$dateKey] = $parsedDate !== '' ? $parsedDate : null;
                }

                $deceasedVal = mb_strtolower(trim((string) ($body['isDeceased'] ?? '')), 'UTF-8');
                $body['isDeceased'] = in_array($deceasedVal, ['wafat', 'true', '1', 'ya'], true);

                foreach (['nik', 'birthDate', 'departureDate'] as $optKey) {
                    if (empty($body[$optKey])) {
                        $body[$optKey] = null;
                    }
                }

                $manualNis = (string) ($body['nis'] ?? '');
                $hasManualNis = (bool) preg_match('/^\d{7,14}$/', $manualNis);

                try {
                    if (!$hasManualNis) {
                        if (empty($body['entryGregorian'])) {
                            throw new ApiError(400, 'Isi No. Induk atau Tgl Masuk Masehi (DD/MM/YYYY) untuk data baru.');
                        }
                        if (empty($body['entryHijri'])) {
                            $body['entryHijri'] = Helpers::gregorianIsoToHijriIso((string) $body['entryGregorian']);
                            if ($body['entryHijri'] === '') {
                                throw new ApiError(400, 'Gagal mengkonversi Tgl Masuk Masehi ke Hijriah. Periksa format tanggal (DD/MM/YYYY).');
                            }
                        }
                    } else {
                        $year = substr($manualNis, 0, 4);
                        if (empty($body['entryGregorian'])) {
                            $body['entryGregorian'] = "{$year}-01-01";
                        }
                        if (empty($body['entryHijri'])) {
                            $body['entryHijri'] = "{$year}-01-01";
                        }
                    }

                    $input = Domain::validateStudentInput($body, true);
                    $student = Db::transaction($pdo, static function (PDO $db) use ($auth, $input, $hasManualNis, $manualNis): array {
                        if ($hasManualNis) {
                            $existing = Db::fetchOne(
                                $db,
                                'SELECT id FROM students WHERE nis = ?
                                 UNION ALL SELECT student_id AS id FROM nis_history WHERE nis = ? LIMIT 1',
                                [$manualNis, $manualNis]
                            );
                            if ($existing !== null) {
                                throw new ApiError(409, "No. Induk \"{$manualNis}\" sudah digunakan.");
                            }
                            $nis = $manualNis;
                        } else {
                            $nis = Domain::generateNis($db, substr($input['entryHijri'], 0, 4), $input['gender']);
                        }

                        $id = Uuid::v4();
                        $fields = array_keys(Helpers::STUDENT_COLUMNS);
                        $columns = array_values(Helpers::STUDENT_COLUMNS);
                        $values = array_map(static fn (string $f): mixed => $input[$f], $fields);
                        $placeholders = Db::placeholders(count($values));

                        Db::query(
                            $db,
                            'INSERT INTO students(id, nis, ' . implode(',', $columns) . ', created_by, updated_by)
                             VALUES (?, ?, ' . $placeholders . ', ?, ?)',
                            [$id, $nis, ...$values, $auth['user']['id'], $auth['user']['id']]
                        );
                        Helpers::recordResidence($db, $id, $input, $auth['user']['id']);
                        Helpers::audit($db, $auth, 'import', 'student', $id, [
                            'source' => 'excel',
                            'nisMode' => $hasManualNis ? 'manual' : 'auto',
                        ]);
                        return ['id' => $id, 'nis' => $nis, 'name' => $input['name']];
                    });
                    $results[] = ['row' => $rowNum, 'status' => 'ok', 'nis' => $student['nis'], 'name' => $student['name']];
                } catch (\Throwable $err) {
                    $results[] = [
                        'row' => $rowNum,
                        'status' => 'error',
                        'name' => !empty($body['name']) ? $body['name'] : '(kosong)',
                        'message' => $err->getMessage(),
                    ];
                }
            }

            $successCount = count(array_filter($results, static fn (array $r): bool => $r['status'] === 'ok'));
            $errorCount = count($results) - $successCount;
            return [
                'status' => 200,
                'json' => ['successCount' => $successCount, 'errorCount' => $errorCount, 'results' => $results],
            ];
        }];

        $routes[] = ['DELETE', '#^/api/students/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'secretary']);
            $studentId = $params[0];

            Db::transaction($pdo, static function (PDO $db) use ($auth, $studentId): void {
                $student = Db::fetchOne(
                    $db,
                    'SELECT id, nis, name, status, gender, entry_hijri FROM students WHERE id = ? FOR UPDATE',
                    [$studentId]
                );
                if ($student === null) {
                    throw new ApiError(404, 'Data santri tidak ditemukan.');
                }

                $familyRows = Db::fetchAll(
                    $db,
                    'SELECT family_id FROM student_family_members WHERE student_id = ? FOR UPDATE',
                    [$studentId]
                );
                $deletedCounts = [];
                $deleteRelated = static function (PDO $db, string $key, string $sql, array $values) use (&$deletedCounts): void {
                    $deletedCounts[$key] = Db::query($db, $sql, $values)->rowCount();
                };

                $deleteRelated($db, 'payments',
                    'DELETE p FROM payments p JOIN student_charges c ON c.id = p.charge_id WHERE c.student_id = ?',
                    [$studentId]
                );
                $deleteRelated($db, 'charges', 'DELETE FROM student_charges WHERE student_id = ?', [$studentId]);
                $deleteRelated($db, 'savingsTransactions', 'DELETE FROM savings_transactions WHERE student_id = ?', [$studentId]);
                $deleteRelated($db, 'examScores', 'DELETE FROM exam_scores WHERE student_id = ?', [$studentId]);
                $deleteRelated($db, 'examParticipants', 'DELETE FROM exam_participants WHERE student_id = ?', [$studentId]);
                $deleteRelated($db, 'promotions', 'DELETE FROM student_promotions WHERE student_id = ?', [$studentId]);
                $deleteRelated($db, 'comments', 'DELETE FROM teacher_comments WHERE student_id = ?', [$studentId]);
                $deleteRelated($db, 'residences', 'DELETE FROM student_residences WHERE student_id = ?', [$studentId]);
                $deleteRelated($db, 'placementHistory', 'DELETE FROM student_placement_history WHERE student_id = ?', [$studentId]);
                $deleteRelated($db, 'statusHistory', 'DELETE FROM student_status_history WHERE student_id = ?', [$studentId]);
                $deleteRelated($db, 'nisHistory', 'DELETE FROM nis_history WHERE student_id = ?', [$studentId]);
                $deleteRelated($db, 'familyMemberships', 'DELETE FROM student_family_members WHERE student_id = ?', [$studentId]);
                $deleteRelated($db, 'studentSecurity', 'DELETE FROM student_security WHERE student_id = ?', [$studentId]);

                Db::query($db, 'DELETE FROM students WHERE id = ?', [$studentId]);
                foreach ($familyRows as $familyRow) {
                    Db::query(
                        $db,
                        'DELETE FROM student_families WHERE id = ? AND NOT EXISTS (
                           SELECT 1 FROM student_family_members WHERE family_id = ?
                         )',
                        [$familyRow['family_id'], $familyRow['family_id']]
                    );
                }

                Helpers::audit($db, $auth, 'delete', 'student', $studentId, [
                    'nis' => $student['nis'],
                    'name' => $student['name'],
                    'status' => $student['status'],
                    'relatedRecordsDeleted' => $deletedCounts,
                ]);
            });

            return ['status' => 204];
        }];

        $routes[] = ['GET', '#^/api/students/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireAuth($req['auth']);
            $id = $params[0];
            $columns = in_array($auth['user']['role'], ['superadmin', 'secretary', 'alumni'], true)
                ? '*'
                : 'id, nis, name, status, gender, class_level, class_section, room';
            $row = Db::fetchOne($pdo, "SELECT {$columns} FROM students WHERE id = ?", [$id]);
            if ($row === null) {
                throw new ApiError(404, 'Data santri tidak ditemukan.');
            }
            if ($auth['user']['role'] === 'alumni' && $row['status'] !== 'alumni') {
                throw new ApiError(404, 'Data alumni tidak ditemukan.');
            }
            return ['status' => 200, 'json' => ['student' => Helpers::normalizeStudent($row)]];
        }];

        $routes[] = ['PATCH', '#^/api/students/([^/]+)/family-card-verification$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'secretary']);
            $id = $params[0];
            $body = $req['body'];

            $status = Helpers::assertEnum(
                $body['status'] ?? null,
                ['pending', 'verified', 'needs_correction'],
                'Status pemeriksaan kartu keluarga'
            );
            $note = Domain::cleanText($body['note'] ?? null, 1000, 'Catatan pemeriksaan');

            $student = Db::transaction($pdo, static function (PDO $db) use ($auth, $id, $status, $note): array {
                $found = Db::fetchOne($db, 'SELECT id FROM students WHERE id = ? FOR UPDATE', [$id]);
                if ($found === null) {
                    throw new ApiError(404, 'Data santri tidak ditemukan.');
                }
                $verified = $status === 'verified';
                Db::query(
                    $db,
                    'UPDATE students
                     SET family_card_status = ?,
                         family_card_verified_at = ' . ($verified ? 'NOW(3)' : 'NULL') . ',
                         family_card_verified_by = ?,
                         family_card_note = ?,
                         updated_by = ?,
                         updated_at = NOW(3)
                     WHERE id = ?',
                    [$status, $verified ? $auth['user']['id'] : null, $note, $auth['user']['id'], $id]
                );
                Helpers::audit($db, $auth, 'update_family_card_verification', 'student', $id, ['status' => $status]);
                $updated = Db::fetchOne(
                    $db,
                    'SELECT id, nis, name, family_card_status, family_card_verified_at, family_card_verified_by, family_card_note
                     FROM students WHERE id = ?',
                    [$id]
                );
                return Helpers::normalizeStudent($updated);
            });

            return ['status' => 200, 'json' => ['student' => $student]];
        }];

        $routes[] = ['PUT', '#^/api/students/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'secretary', 'alumni']);
            $id = $params[0];
            $body = $req['body'];

            $student = Db::transaction($pdo, static function (PDO $db) use ($auth, $id, $body): array {
                $existing = Db::fetchOne($db, 'SELECT * FROM students WHERE id = ? FOR UPDATE', [$id]);
                if ($existing === null) {
                    throw new ApiError(404, 'Data santri tidak ditemukan.');
                }
                $alumniLimited = $auth['user']['role'] === 'alumni';
                if ($alumniLimited && $existing['status'] !== 'alumni') {
                    throw new ApiError(403, 'Admin alumni hanya dapat mengubah data alumni.');
                }

                $existingInput = [
                    'name' => $existing['name'],
                    'nik' => $existing['nik'],
                    'gender' => $existing['gender'],
                    'entryGregorian' => $existing['entry_gregorian'],
                    'entryHijri' => $existing['entry_hijri'],
                    'birthPlace' => $existing['birth_place'],
                    'birthDate' => $existing['birth_date'],
                    'provinceCode' => $existing['province_code'],
                    'province' => $existing['province'],
                    'regencyCode' => $existing['regency_code'],
                    'regency' => $existing['regency'],
                    'districtCode' => $existing['district_code'],
                    'district' => $existing['district'],
                    'villageCode' => $existing['village_code'],
                    'village' => $existing['village'],
                    'hamlet' => $existing['hamlet'],
                    'fatherName' => $existing['father_name'],
                    'motherName' => $existing['mother_name'],
                    'parentContact' => $existing['parent_contact'],
                    'classLevel' => $existing['class_level'],
                    'classSection' => $existing['class_section'],
                    'room' => $existing['room'],
                    'departureDate' => $existing['departure_date'],
                    'alumniContact' => $existing['alumni_contact'],
                    'isDeceased' => (bool) $existing['is_deceased'],
                    'status' => $existing['status'],
                ];

                $merged = array_merge($existingInput, $body);
                $merged['status'] = !empty($body['status']) ? $body['status'] : $existing['status'];

                $input = Domain::validateStudentInput($merged, false, $alumniLimited);
                if ($alumniLimited) {
                    $input['status'] = $existing['status'];
                }
                if (!$alumniLimited && $input['status'] === 'alumni') {
                    $input['classLevel'] = '';
                    $input['classSection'] = '';
                    $input['room'] = '';
                }

                $changedNisIdentity = !$alumniLimited && (
                    $input['gender'] !== $existing['gender'] ||
                    substr($input['entryHijri'], 0, 4) !== substr($existing['entry_hijri'], 0, 4)
                );
                $nis = $existing['nis'];
                if ($changedNisIdentity) {
                    if ($auth['user']['role'] !== 'superadmin') {
                        throw new ApiError(403, 'Perubahan tahun masuk atau jenis kelamin yang memengaruhi nomor induk harus dilakukan super admin.');
                    }
                    $reason = (string) Domain::cleanText($body['nisCorrectionReason'] ?? null, 500, 'Alasan koreksi NIS', false);
                    Db::query(
                        $db,
                        'INSERT INTO nis_history(id, student_id, nis, gender, reason, changed_by)
                         VALUES (?, ?, ?, ?, ?, ?)',
                        [Uuid::v4(), $existing['id'], $existing['nis'], $existing['gender'], $reason, $auth['user']['id']]
                    );
                    $nis = Domain::generateNis($db, substr($input['entryHijri'], 0, 4), $input['gender']);
                }

                $permittedFields = $alumniLimited
                    ? [
                        'name', 'birthPlace', 'birthDate', 'provinceCode', 'province', 'regencyCode', 'regency',
                        'districtCode', 'district', 'villageCode', 'village', 'hamlet', 'fatherName', 'motherName',
                        'nik', 'parentContact', 'departureDate', 'alumniContact', 'isDeceased',
                    ]
                    : array_keys(Helpers::STUDENT_COLUMNS);

                $fields = array_values(array_filter(
                    $permittedFields,
                    static fn (string $f): bool => $f !== 'status' || !$alumniLimited
                ));
                $assignments = array_map(static fn (string $f): string => Helpers::STUDENT_COLUMNS[$f] . ' = ?', $fields);
                $values = array_map(static fn (string $f): mixed => $input[$f], $fields);

                $queryParams = [...$values, $nis];

                $familyCardSql = '';
                if (!$alumniLimited && array_key_exists('familyCardStatus', $body)) {
                    $nextFamilyCardStatus = Helpers::assertEnum(
                        $body['familyCardStatus'],
                        ['pending', 'verified'],
                        'Status setor Kartu Keluarga'
                    );
                    if ($nextFamilyCardStatus === 'verified') {
                        $familyCardSql = ', family_card_status = ?, family_card_verified_at = COALESCE(family_card_verified_at, NOW(3)), family_card_verified_by = COALESCE(family_card_verified_by, ?)';
                        $queryParams[] = $nextFamilyCardStatus;
                        $queryParams[] = $auth['user']['id'];
                    } else {
                        $familyCardSql = ', family_card_status = ?, family_card_verified_at = NULL, family_card_verified_by = NULL';
                        $queryParams[] = $nextFamilyCardStatus;
                    }
                }

                $queryParams[] = $auth['user']['id'];
                $queryParams[] = $existing['id'];

                Db::query(
                    $db,
                    'UPDATE students SET ' . implode(', ', $assignments) . ', nis = ?' . $familyCardSql . ',
                     updated_by = ?, updated_at = NOW(3)
                     WHERE id = ?',
                    $queryParams
                );

                $updated = Db::fetchOne($db, 'SELECT * FROM students WHERE id = ?', [$existing['id']]);

                $placementChanged = false;
                foreach (['class_level', 'class_section', 'room'] as $f) {
                    if ($existing[$f] !== $updated[$f]) {
                        $placementChanged = true;
                        break;
                    }
                }
                if ($placementChanged) {
                    Db::query(
                        $db,
                        'INSERT INTO student_placement_history(
                           id, student_id, old_class_level, old_class_section, old_room,
                           new_class_level, new_class_section, new_room, changed_by
                         ) VALUES (?,?,?,?,?,?,?,?,?)',
                        [
                            Uuid::v4(),
                            $existing['id'],
                            $existing['class_level'],
                            $existing['class_section'],
                            $existing['room'],
                            $updated['class_level'],
                            $updated['class_section'],
                            $updated['room'],
                            $auth['user']['id'],
                        ]
                    );
                }

                $residenceChanged = false;
                foreach ([
                    'province_code', 'province', 'regency_code', 'regency',
                    'district_code', 'district', 'village_code', 'village', 'hamlet',
                ] as $f) {
                    if ($existing[$f] !== $updated[$f]) {
                        $residenceChanged = true;
                        break;
                    }
                }
                if ($residenceChanged) {
                    Helpers::recordResidence($db, $existing['id'], $input, $auth['user']['id']);
                }

                if ($existing['status'] !== $updated['status']) {
                    $statusReason = (string) Domain::cleanText($body['statusReason'] ?? null, 500, 'Alasan perubahan status', false);
                    Db::query(
                        $db,
                        'INSERT INTO student_status_history(id, student_id, old_status, new_status, reason, changed_by)
                         VALUES (?, ?, ?, ?, ?, ?)',
                        [Uuid::v4(), $existing['id'], $existing['status'], $updated['status'], $statusReason, $auth['user']['id']]
                    );
                }

                Helpers::audit($db, $auth, 'update', 'student', $existing['id'], [
                    'statusChanged' => $existing['status'] !== $updated['status'],
                    'nisChanged' => $existing['nis'] !== $nis,
                ]);
                return Helpers::normalizeStudent($updated);
            });

            return ['status' => 200, 'json' => ['student' => $student]];
        }];

        $routes[] = ['GET', '#^/api/students/([^/]+)/history/residences$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireRoles($req['auth'], ['superadmin', 'secretary', 'alumni']);
            $id = $params[0];
            if ($auth['user']['role'] === 'alumni') {
                $student = Db::fetchOne($pdo, 'SELECT status FROM students WHERE id = ?', [$id]);
                if ($student === null || $student['status'] !== 'alumni') {
                    throw new ApiError(404, 'Data alumni tidak ditemukan.');
                }
            }
            $rows = Db::fetchAll(
                $pdo,
                'SELECT * FROM student_residences WHERE student_id = ? ORDER BY valid_from DESC, created_at DESC',
                [$id]
            );
            $rows = array_map(static fn (array $r): array => Helpers::normalizeTimestampFields($r, ['created_at']), $rows);
            return ['status' => 200, 'json' => ['residences' => $rows]];
        }];

        $routes[] = ['GET', '#^/api/students/([^/]+)/history/placements$#', static function (array $req, array $params) use ($pdo): array {
            Auth::requireRoles($req['auth'], ['superadmin', 'secretary', 'alumni']);
            $rows = Db::fetchAll(
                $pdo,
                'SELECT * FROM student_placement_history WHERE student_id = ? ORDER BY changed_at DESC',
                [$params[0]]
            );
            $rows = array_map(static fn (array $r): array => Helpers::normalizeTimestampFields($r, ['changed_at']), $rows);
            return ['status' => 200, 'json' => ['placements' => $rows]];
        }];

        $routes[] = ['DELETE', '#^/api/students/([^/]+)/history/([^/]+)/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'secretary']);
            [$studentId, $kind, $historyId] = $params;
            $table = $kind === 'residences'
                ? 'student_residences'
                : ($kind === 'placements' ? 'student_placement_history' : null);
            if ($table === null) {
                throw new ApiError(404, 'Jenis riwayat tidak ditemukan.');
            }
            $stmt = Db::query($pdo, "DELETE FROM {$table} WHERE id = ? AND student_id = ?", [$historyId, $studentId]);
            if ($stmt->rowCount() === 0) {
                throw new ApiError(404, 'Riwayat tidak ditemukan.');
            }
            Helpers::audit($pdo, $auth, 'delete_history', "student_{$kind}", $historyId, ['studentId' => $studentId]);
            return ['status' => 204];
        }];

        $routes[] = ['GET', '#^/api/regions/provinces\.json$#', static function (array $req): array {
            Auth::requireAuth($req['auth']);
            $payload = Helpers::validateRegionPath('provinces', 'https://wilayah.id/api/provinces.json');
            return ['status' => 200, 'json' => $payload];
        }];

        $routes[] = ['GET', '#^/api/regions/([^/]+)/([^/]+)\.json$#', static function (array $req, array $params): array {
            Auth::requireAuth($req['auth']);
            $level = Helpers::assertEnum($params[0], ['regencies', 'districts', 'villages'], 'Tingkat wilayah');
            $parentCode = trim($params[1]);
            if (!preg_match('/^[0-9.]{1,20}$/', $parentCode)) {
                throw new ApiError(400, 'Kode wilayah induk tidak valid.');
            }
            $payload = Helpers::validateRegionPath(
                "{$level}:{$parentCode}",
                "https://wilayah.id/api/{$level}/" . rawurlencode($parentCode) . '.json'
            );
            return ['status' => 200, 'json' => $payload];
        }];

        $routes[] = ['GET', '#^/api/classes$#', static function (array $req) use ($pdo): array {
            Auth::requireAuth($req['auth']);
            $values = [];
            $where = '';
            if (!empty($req['query']['academicYear'])) {
                $values[] = Helpers::assertAcademicYear($req['query']['academicYear']);
                $where = 'WHERE academic_year = ?';
            }
            $rows = Db::fetchAll(
                $pdo,
                "SELECT * FROM class_groups {$where} ORDER BY academic_year DESC, class_level, class_section",
                $values
            );
            return ['status' => 200, 'json' => ['classes' => array_map([Helpers::class, 'normalizeClassGroup'], $rows)]];
        }];

        $routes[] = ['POST', '#^/api/classes$#', static function (array $req) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'secretary']);
            $body = $req['body'];

            $year = Helpers::assertAcademicYear($body['academicYear'] ?? null);
            $level = (string) Domain::cleanText($body['classLevel'] ?? null, 80, 'Tingkatan kelas', false);
            $section = Domain::cleanText($body['classSection'] ?? '', 80, 'Nama kelas') ?? '';
            $id = Uuid::v4();

            $created = Db::transaction($pdo, static function (PDO $db) use ($auth, $id, $year, $level, $section): array {
                Db::query(
                    $db,
                    'INSERT INTO class_groups(id, academic_year, class_level, class_section, created_by)
                     VALUES (?, ?, ?, ?, ?)',
                    [$id, $year, $level, $section, $auth['user']['id']]
                );
                Helpers::audit($db, $auth, 'create', 'class_group', $id);
                $row = Db::fetchOne($db, 'SELECT * FROM class_groups WHERE id = ?', [$id]);
                return Helpers::normalizeClassGroup($row);
            });

            return ['status' => 201, 'json' => ['classGroup' => $created]];
        }];

        $routes[] = ['GET', '#^/api/class-levels$#', static function (array $req) use ($pdo): array {
            Auth::requireAuth($req['auth']);
            $values = [];
            $filters = [];
            if (!empty($req['query']['gender'])) {
                $values[] = Helpers::assertEnum($req['query']['gender'], Domain::GENDERS, 'Jenis kelamin');
                $filters[] = 'gender = ?';
            }
            $where = $filters !== [] ? 'WHERE ' . implode(' AND ', $filters) : '';
            $rows = Db::fetchAll(
                $pdo,
                "SELECT * FROM class_levels {$where} ORDER BY gender, sort_order, name",
                $values
            );
            return ['status' => 200, 'json' => ['classLevels' => array_map([Helpers::class, 'normalizeClassLevel'], $rows)]];
        }];

        $routes[] = ['POST', '#^/api/class-levels$#', static function (array $req) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'secretary']);
            $body = $req['body'];

            $gender = Helpers::assertEnum($body['gender'] ?? null, Domain::GENDERS, 'Jenis kelamin');
            $name = (string) Domain::cleanText($body['name'] ?? null, 80, 'Tingkatan kelas', false);
            $order = isset($body['sortOrder']) && is_numeric($body['sortOrder']) ? (int) $body['sortOrder'] : 0;
            $id = Uuid::v4();

            Db::query(
                $pdo,
                'INSERT INTO class_levels(id, gender, name, sort_order, created_by, is_active)
                 VALUES (?, ?, ?, ?, ?, 1)
                 ON DUPLICATE KEY UPDATE sort_order = VALUES(sort_order), is_active = 1',
                [$id, $gender, $name, $order, $auth['user']['id']]
            );
            $row = Db::fetchOne($pdo, 'SELECT * FROM class_levels WHERE gender = ? AND name = ?', [$gender, $name]);
            return ['status' => 201, 'json' => ['classLevel' => Helpers::normalizeClassLevel($row)]];
        }];

        $routes[] = ['DELETE', '#^/api/class-levels/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'secretary']);
            $stmt = Db::query($pdo, 'UPDATE class_levels SET is_active = 0 WHERE id = ?', [$params[0]]);
            if ($stmt->rowCount() === 0) {
                throw new ApiError(404, 'Tingkatan tidak ditemukan.');
            }
            return ['status' => 204];
        }];

        $routes[] = ['PATCH', '#^/api/class-levels/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'secretary']);
            $id = $params[0];
            $body = $req['body'];
            $name = (string) Domain::cleanText($body['name'] ?? null, 80, 'Tingkatan kelas', false);
            $sortOrder = isset($body['sortOrder']) && is_numeric($body['sortOrder']) ? (int) $body['sortOrder'] : 0;

            $result = Db::transaction($pdo, static function (PDO $db) use ($auth, $id, $name, $sortOrder): array {
                $current = Db::fetchOne($db, 'SELECT * FROM class_levels WHERE id = ? FOR UPDATE', [$id]);
                if ($current === null) {
                    throw new ApiError(404, 'Tingkatan tidak ditemukan.');
                }
                Db::query($db, 'UPDATE class_levels SET name = ?, sort_order = ? WHERE id = ?', [$name, $sortOrder, $id]);
                if ($current['name'] !== $name) {
                    $changed = Db::fetchAll(
                        $db,
                        "SELECT id, class_level, class_section, room FROM students
                         WHERE gender = ? AND class_level = ? AND status = 'santri' FOR UPDATE",
                        [$current['gender'], $current['name']]
                    );
                    foreach ($changed as $st) {
                        Db::query(
                            $db,
                            'UPDATE students SET class_level = ?, updated_by = ?, updated_at = NOW(3) WHERE id = ?',
                            [$name, $auth['user']['id'], $st['id']]
                        );
                        Db::query(
                            $db,
                            'INSERT INTO student_placement_history(
                               id, student_id, old_class_level, old_class_section, old_room,
                               new_class_level, new_class_section, new_room, changed_by
                             ) VALUES (?,?,?,?,?,?,?,?,?)',
                            [
                                Uuid::v4(), $st['id'], $current['name'], $st['class_section'], $st['room'],
                                $name, $st['class_section'], $st['room'], $auth['user']['id'],
                            ]
                        );
                    }
                }
                $updated = Db::fetchOne($db, 'SELECT * FROM class_levels WHERE id = ?', [$id]);
                return Helpers::normalizeClassLevel($updated);
            });

            return ['status' => 200, 'json' => ['classLevel' => $result]];
        }];

        $routes[] = ['GET', '#^/api/rooms$#', static function (array $req) use ($pdo): array {
            Auth::requireAuth($req['auth']);
            $values = [];
            $where = 'WHERE is_active = 1';
            if (!empty($req['query']['gender'])) {
                $values[] = Helpers::assertEnum($req['query']['gender'], Domain::GENDERS, 'Jenis kelamin');
                $where = 'WHERE gender = ? AND is_active = 1';
            }
            $rows = Db::fetchAll($pdo, "SELECT * FROM rooms {$where} ORDER BY gender, name", $values);
            return ['status' => 200, 'json' => ['rooms' => array_map([Helpers::class, 'normalizeRoom'], $rows)]];
        }];

        $routes[] = ['POST', '#^/api/rooms$#', static function (array $req) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'secretary']);
            $body = $req['body'];
            $gender = Helpers::assertEnum($body['gender'] ?? null, Domain::GENDERS, 'Jenis kelamin');
            $name = (string) Domain::cleanText($body['name'] ?? null, 120, 'Nama kamar', false);
            $id = Uuid::v4();

            $room = Db::transaction($pdo, static function (PDO $db) use ($auth, $id, $gender, $name): array {
                Db::query(
                    $db,
                    'INSERT INTO rooms(id, gender, name, created_by, is_active)
                     VALUES (?, ?, ?, ?, 1)
                     ON DUPLICATE KEY UPDATE is_active = 1',
                    [$id, $gender, $name, $auth['user']['id']]
                );
                $row = Db::fetchOne($db, 'SELECT * FROM rooms WHERE gender = ? AND name = ?', [$gender, $name]);
                Helpers::audit($db, $auth, 'create', 'room', $row['id']);
                return Helpers::normalizeRoom($row);
            });

            return ['status' => 201, 'json' => ['room' => $room]];
        }];

        $routes[] = ['DELETE', '#^/api/rooms/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'secretary']);
            $stmt = Db::query($pdo, 'DELETE FROM rooms WHERE id = ?', [$params[0]]);
            if ($stmt->rowCount() === 0) {
                throw new ApiError(404, 'Kamar tidak ditemukan.');
            }
            return ['status' => 204];
        }];

        $routes[] = ['PATCH', '#^/api/rooms/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'secretary']);
            $id = $params[0];
            $name = (string) Domain::cleanText($req['body']['name'] ?? null, 120, 'Nama kamar', false);

            $room = Db::transaction($pdo, static function (PDO $db) use ($auth, $id, $name): array {
                $current = Db::fetchOne($db, 'SELECT * FROM rooms WHERE id = ? FOR UPDATE', [$id]);
                if ($current === null) {
                    throw new ApiError(404, 'Kamar tidak ditemukan.');
                }
                Db::query($db, 'UPDATE rooms SET name = ? WHERE id = ?', [$name, $id]);
                if ($current['name'] !== $name) {
                    $changed = Db::fetchAll(
                        $db,
                        "SELECT id, class_level, class_section, room FROM students
                         WHERE gender = ? AND room = ? AND status = 'santri' FOR UPDATE",
                        [$current['gender'], $current['name']]
                    );
                    foreach ($changed as $st) {
                        Db::query(
                            $db,
                            'UPDATE students SET room = ?, updated_by = ?, updated_at = NOW(3) WHERE id = ?',
                            [$name, $auth['user']['id'], $st['id']]
                        );
                        Db::query(
                            $db,
                            'INSERT INTO student_placement_history(
                               id, student_id, old_class_level, old_class_section, old_room,
                               new_class_level, new_class_section, new_room, changed_by
                             ) VALUES (?,?,?,?,?,?,?,?,?)',
                            [
                                Uuid::v4(), $st['id'], $st['class_level'], $st['class_section'], $current['name'],
                                $st['class_level'], $st['class_section'], $name, $auth['user']['id'],
                            ]
                        );
                    }
                }
                $updated = Db::fetchOne($db, 'SELECT * FROM rooms WHERE id = ?', [$id]);
                return Helpers::normalizeRoom($updated);
            });

            return ['status' => 200, 'json' => ['room' => $room]];
        }];
    }

    private static function phpIniSizeToBytes(string $value): int
    {
        $value = trim($value);
        if ($value === '') {
            return 0;
        }
        $unit = strtolower(substr($value, -1));
        $number = (float) $value;
        return (int) ($number * match ($unit) {
            'g' => 1024 ** 3,
            'm' => 1024 ** 2,
            'k' => 1024,
            default => 1,
        });
    }
}
