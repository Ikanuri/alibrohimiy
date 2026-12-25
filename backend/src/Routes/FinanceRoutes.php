<?php

declare(strict_types=1);

namespace App\Routes;

use App\ApiError;
use App\Auth;
use App\ChangeLog;
use App\Db;
use App\Domain;
use App\Helpers;
use App\QrCode;
use App\RateLimiter;
use App\Uuid;
use PDO;

final class FinanceRoutes
{
    private static function parseIntValue(mixed $val): ?int
    {
        if (is_bool($val) || is_array($val) || is_object($val) || $val === null || $val === '') {
            return null;
        }
        if (is_int($val)) {
            return $val;
        }
        if ((is_float($val) || is_string($val)) && is_numeric($val)) {
            $f = (float) $val;
            if (is_finite($f) && floor($f) === $f && $f >= PHP_INT_MIN && $f <= PHP_INT_MAX) {
                return (int) $f;
            }
        }
        return null;
    }

    private static function createChargesForFee(PDO $db, array $fee, string $userId): array
    {
        $allSantri = Db::fetchAll(
            $db,
            "SELECT s.id, s.class_level, s.entry_gregorian, s.created_at, fm.family_id
             FROM students s
             LEFT JOIN student_family_members fm ON fm.student_id = s.id
             WHERE s.status = 'santri' AND s.archived_at IS NULL
             ORDER BY s.entry_gregorian, s.created_at, s.id"
        );

        $existingRows = Db::fetchAll(
            $db,
            'SELECT student_id FROM student_charges WHERE fee_type_id = ?',
            [$fee['id']]
        );
        $alreadyCharged = [];
        foreach ($existingRows as $er) {
            $alreadyCharged[$er['student_id']] = true;
        }

        $familyOrderCounter = [];
        $eligibleCount = 0;
        $chargesCreated = 0;
        $feeAmount = (int) $fee['amount'];
        $feeDiscount = (int) $fee['sibling_discount_percent'];
        $feeClass = $fee['class_level'];
        $feeDueDate = $fee['due_date'];

        foreach ($allSantri as $st) {
            $familyOrder = 1;
            if (!empty($st['family_id'])) {
                $fid = $st['family_id'];
                $familyOrderCounter[$fid] = ($familyOrderCounter[$fid] ?? 0) + 1;
                $familyOrder = $familyOrderCounter[$fid];
            }

            if ($feeClass !== null && $st['class_level'] !== $feeClass) {
                continue;
            }
            $eligibleCount++;

            if (isset($alreadyCharged[$st['id']])) {
                continue;
            }

            $discountPercent = ($feeDiscount > 0 && !empty($st['family_id']) && $familyOrder > 1)
                ? $feeDiscount
                : 0;
            $amountDue = (int) round($feeAmount * (100 - $discountPercent) / 100.0);

            Db::query(
                $db,
                'INSERT INTO student_charges(
                   id, fee_type_id, student_id, base_amount, amount_due, sibling_discount_percent,
                   due_date, created_by
                 ) VALUES (?,?,?,?,?,?,?,?)',
                [Uuid::v4(), $fee['id'], $st['id'], $feeAmount, $amountDue, $discountPercent, $feeDueDate, $userId]
            );
            $chargesCreated++;
        }

        return [
            'chargesCreated' => $chargesCreated,
            'skippedExisting' => max(0, $eligibleCount - $chargesCreated),
        ];
    }

    public static function register(array &$routes, PDO $pdo): void
    {
        $routes[] = ['GET', '#^/api/finance/policies/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            Auth::requireRoles($req['auth'], ['superadmin', 'finance']);
            $year = Helpers::assertAcademicYear($params[0]);
            $row = Db::fetchOne($pdo, 'SELECT * FROM finance_policies WHERE academic_year = ?', [$year]);
            if ($row !== null) {
                $row['sibling_discount_percent'] = (int) $row['sibling_discount_percent'];
                $row = Helpers::normalizeTimestampFields($row, ['updated_at']);
            }
            return ['status' => 200, 'json' => ['policy' => $row]];
        }];

        $routes[] = ['PUT', '#^/api/finance/policies/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'finance']);
            $year = Helpers::assertAcademicYear($params[0]);
            $body = $req['body'];

            $academicStart = (string) Domain::validateIsoDate($body['academicStart'] ?? null, 'Tanggal mulai tahun pelajaran');
            $academicEnd = (string) Domain::validateIsoDate($body['academicEnd'] ?? null, 'Tanggal akhir tahun pelajaran');
            if ($academicEnd < $academicStart) {
                throw new ApiError(400, 'Tanggal akhir tahun pelajaran tidak boleh sebelum tanggal mulai.');
            }

            $policy = Db::transaction($pdo, static function (PDO $db) use ($auth, $year, $academicStart, $academicEnd): array {
                ChangeLog::track($db, 'finance_policies', ['academic_year' => $year]);
                Db::query(
                    $db,
                    'INSERT INTO finance_policies(academic_year, academic_start, academic_end, updated_by)
                     VALUES (?,?,?,?)
                     ON DUPLICATE KEY UPDATE
                       academic_start = VALUES(academic_start),
                       academic_end = VALUES(academic_end),
                       updated_by = VALUES(updated_by),
                       updated_at = NOW(3)',
                    [$year, $academicStart, $academicEnd, $auth['user']['id']]
                );
                Helpers::audit($db, $auth, 'update', 'finance_policy', $year, [
                    'note' => 'Perubahan tanggal tahun pelajaran tidak mengubah tagihan yang sudah dibuat.',
                ]);
                $row = Db::fetchOne($db, 'SELECT * FROM finance_policies WHERE academic_year = ?', [$year]);
                $row['sibling_discount_percent'] = (int) $row['sibling_discount_percent'];
                return Helpers::normalizeTimestampFields($row, ['updated_at']);
            });

            return ['status' => 200, 'json' => ['policy' => $policy]];
        }];

        $routes[] = ['GET', '#^/api/finance/families$#', static function (array $req) use ($pdo): array {
            Auth::requireRoles($req['auth'], ['superadmin', 'finance']);
            $families = Db::fetchAll(
                $pdo,
                'SELECT id, family_name, verified_at, created_at FROM student_families ORDER BY family_name'
            );
            $memberRows = Db::fetchAll(
                $pdo,
                'SELECT fm.family_id, s.id AS student_id, s.nis, s.name, s.entry_gregorian
                 FROM student_family_members fm
                 JOIN students s ON s.id = fm.student_id
                 WHERE s.archived_at IS NULL
                 ORDER BY s.entry_gregorian, s.created_at, s.id'
            );

            $membersByFamily = [];
            foreach ($memberRows as $m) {
                $membersByFamily[$m['family_id']][] = [
                    'studentId' => $m['student_id'],
                    'nis' => $m['nis'],
                    'name' => $m['name'],
                    'entryDate' => $m['entry_gregorian'],
                ];
            }

            $result = array_map(static function (array $f) use ($membersByFamily): array {
                $f = Helpers::normalizeTimestampFields($f, ['verified_at', 'created_at']);
                $f['members'] = $membersByFamily[$f['id']] ?? [];
                return $f;
            }, $families);

            return ['status' => 200, 'json' => ['families' => $result]];
        }];

        $routes[] = ['PATCH', '#^/api/finance/families/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'finance']);
            $familyId = $params[0];
            $familyName = (string) Domain::cleanText($req['body']['familyName'] ?? null, 120, 'Nama/label keluarga', false);

            $family = Db::transaction($pdo, static function (PDO $db) use ($auth, $familyId, $familyName): array {
                $found = Db::fetchOne($db, 'SELECT id FROM student_families WHERE id = ? FOR UPDATE', [$familyId]);
                if ($found === null) {
                    throw new ApiError(404, 'Data keluarga tidak ditemukan.');
                }
                ChangeLog::track($db, 'student_families', ['id' => $familyId]);
                Db::query($db, 'UPDATE student_families SET family_name = ? WHERE id = ?', [$familyName, $familyId]);
                Helpers::audit($db, $auth, 'rename', 'student_family', $familyId, ['familyName' => $familyName]);
                return ['id' => $familyId, 'family_name' => $familyName];
            });

            return ['status' => 200, 'json' => ['family' => $family]];
        }];

        $routes[] = ['POST', '#^/api/finance/families$#', static function (array $req) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'finance']);
            $body = $req['body'];

            $familyName = (string) Domain::cleanText($body['familyName'] ?? null, 120, 'Nama/label keluarga', false);
            $rawIds = is_array($body['studentIds'] ?? null) ? $body['studentIds'] : [];
            $studentIds = array_values(array_unique(array_map(
                static fn ($id): string => (string) Domain::cleanText($id, 36, 'ID santri', false),
                $rawIds
            )));
            if (count($studentIds) < 2) {
                throw new ApiError(400, 'Pilih setidaknya dua santri untuk satu keluarga.');
            }

            $family = Db::transaction($pdo, static function (PDO $db) use ($auth, $familyName, $studentIds): array {
                $ph = Db::placeholders(count($studentIds));
                $eligible = Db::fetchAll(
                    $db,
                    "SELECT id FROM students WHERE id IN ({$ph}) AND status = 'santri' AND archived_at IS NULL FOR UPDATE",
                    $studentIds
                );
                if (count($eligible) !== count($studentIds)) {
                    throw new ApiError(400, 'Semua anggota keluarga harus santri aktif.');
                }
                $existing = Db::fetchOne(
                    $db,
                    "SELECT student_id FROM student_family_members WHERE student_id IN ({$ph}) LIMIT 1 FOR UPDATE",
                    $studentIds
                );
                if ($existing !== null) {
                    throw new ApiError(409, 'Ada santri yang sudah terhubung ke keluarga lain.');
                }

                $familyId = Uuid::v4();
                ChangeLog::track($db, 'student_families', ['id' => $familyId]);
                ChangeLog::track($db, 'student_family_members', ['family_id' => $familyId]);
                Db::query(
                    $db,
                    'INSERT INTO student_families(id, family_name, verified_by, created_by) VALUES (?,?,?,?)',
                    [$familyId, $familyName, $auth['user']['id'], $auth['user']['id']]
                );
                foreach ($studentIds as $sid) {
                    Db::query(
                        $db,
                        'INSERT INTO student_family_members(family_id, student_id, linked_by) VALUES (?,?,?)',
                        [$familyId, $sid, $auth['user']['id']]
                    );
                }
                Helpers::audit($db, $auth, 'create', 'student_family', $familyId, [
                    'verified' => true,
                    'memberCount' => count($studentIds),
                ]);
                $row = Db::fetchOne($db, 'SELECT * FROM student_families WHERE id = ?', [$familyId]);
                return Helpers::normalizeTimestampFields($row, ['verified_at', 'created_at']);
            });

            return ['status' => 201, 'json' => ['family' => $family]];
        }];

        $routes[] = ['POST', '#^/api/finance/families/([^/]+)/members$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'finance']);
            $familyId = $params[0];
            $studentId = (string) Domain::cleanText($req['body']['studentId'] ?? null, 36, 'ID santri', false);

            $member = Db::transaction($pdo, static function (PDO $db) use ($auth, $familyId, $studentId): array {
                $family = Db::fetchOne($db, 'SELECT id FROM student_families WHERE id = ? FOR UPDATE', [$familyId]);
                if ($family === null) {
                    throw new ApiError(404, 'Data keluarga tidak ditemukan.');
                }
                $student = Db::fetchOne($db, "SELECT id FROM students WHERE id = ? AND status = 'santri' AND archived_at IS NULL FOR UPDATE", [$studentId]);
                if ($student === null) {
                    throw new ApiError(400, 'Anggota harus merupakan santri aktif.');
                }
                $existing = Db::fetchOne($db, 'SELECT family_id FROM student_family_members WHERE student_id = ? FOR UPDATE', [$studentId]);
                if ($existing !== null) {
                    throw new ApiError(409, 'Santri sudah terhubung ke keluarga lain.');
                }
                ChangeLog::track($db, 'student_family_members', ['family_id' => $familyId, 'student_id' => $studentId]);
                Db::query(
                    $db,
                    'INSERT INTO student_family_members(family_id, student_id, linked_by) VALUES (?,?,?)',
                    [$familyId, $studentId, $auth['user']['id']]
                );
                Helpers::audit($db, $auth, 'add_member', 'student_family', $familyId, ['studentId' => $studentId]);
                $row = Db::fetchOne(
                    $db,
                    'SELECT * FROM student_family_members WHERE family_id = ? AND student_id = ?',
                    [$familyId, $studentId]
                );
                return Helpers::normalizeTimestampFields($row, ['linked_at']);
            });

            return ['status' => 201, 'json' => ['member' => $member]];
        }];

        $routes[] = ['PATCH', '#^/api/finance/families/([^/]+)/members/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'finance']);
            [$familyId, $studentId] = $params;
            $replacementStudentId = (string) Domain::cleanText($req['body']['replacementStudentId'] ?? null, 36, 'ID santri pengganti', false);

            $member = Db::transaction($pdo, static function (PDO $db) use ($auth, $familyId, $studentId, $replacementStudentId): array {
                $family = Db::fetchOne($db, 'SELECT id FROM student_families WHERE id = ? FOR UPDATE', [$familyId]);
                if ($family === null) {
                    throw new ApiError(404, 'Data keluarga tidak ditemukan.');
                }
                $current = Db::fetchOne(
                    $db,
                    'SELECT student_id FROM student_family_members WHERE family_id = ? AND student_id = ? FOR UPDATE',
                    [$familyId, $studentId]
                );
                if ($current === null) {
                    throw new ApiError(404, 'Anggota keluarga tidak ditemukan.');
                }
                $student = Db::fetchOne($db, "SELECT id FROM students WHERE id = ? AND status = 'santri' AND archived_at IS NULL FOR UPDATE", [$replacementStudentId]);
                if ($student === null) {
                    throw new ApiError(400, 'Anggota pengganti harus merupakan santri aktif.');
                }
                $existingLink = Db::fetchOne($db, 'SELECT family_id FROM student_family_members WHERE student_id = ? FOR UPDATE', [$replacementStudentId]);
                if ($existingLink !== null) {
                    throw new ApiError(409, 'Santri pengganti sudah terhubung ke keluarga lain.');
                }
                ChangeLog::track($db, 'student_family_members', ['family_id' => $familyId, 'student_id' => [$studentId, $replacementStudentId]]);
                Db::query(
                    $db,
                    'DELETE FROM student_family_members WHERE family_id = ? AND student_id = ?',
                    [$familyId, $studentId]
                );
                Db::query(
                    $db,
                    'INSERT INTO student_family_members(family_id, student_id, linked_by) VALUES (?,?,?)',
                    [$familyId, $replacementStudentId, $auth['user']['id']]
                );
                Helpers::audit($db, $auth, 'replace_member', 'student_family', $familyId, [
                    'removedStudentId' => $studentId,
                    'replacementStudentId' => $replacementStudentId,
                ]);
                $row = Db::fetchOne(
                    $db,
                    'SELECT * FROM student_family_members WHERE family_id = ? AND student_id = ?',
                    [$familyId, $replacementStudentId]
                );
                return Helpers::normalizeTimestampFields($row, ['linked_at']);
            });

            return ['status' => 200, 'json' => ['member' => $member]];
        }];

        $routes[] = ['DELETE', '#^/api/finance/families/([^/]+)/members/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'finance']);
            [$familyId, $studentId] = $params;

            $removed = Db::transaction($pdo, static function (PDO $db) use ($auth, $familyId, $studentId): array {
                $existing = Db::fetchOne(
                    $db,
                    'SELECT student_id FROM student_family_members WHERE family_id = ? AND student_id = ? FOR UPDATE',
                    [$familyId, $studentId]
                );
                if ($existing === null) {
                    throw new ApiError(404, 'Anggota keluarga tidak ditemukan.');
                }
                ChangeLog::track($db, 'student_family_members', ['family_id' => $familyId, 'student_id' => $studentId]);
                Db::query(
                    $db,
                    'DELETE FROM student_family_members WHERE family_id = ? AND student_id = ?',
                    [$familyId, $studentId]
                );
                Helpers::audit($db, $auth, 'remove_member', 'student_family', $familyId, [
                    'studentId' => $studentId,
                    'note' => 'Tagihan yang sudah dibuat tetap memakai nilai sebelumnya.',
                ]);
                return ['student_id' => $studentId];
            });

            return ['status' => 200, 'json' => ['removed' => $removed]];
        }];

        $routes[] = ['GET', '#^/api/finance/fees$#', static function (array $req) use ($pdo): array {
            Auth::requireRoles($req['auth'], ['superadmin', 'finance']);
            $values = [];
            $where = '';
            if (!empty($req['query']['academicYear'])) {
                $values[] = Helpers::assertAcademicYear($req['query']['academicYear']);
                $where = 'WHERE academic_year = ?';
            }
            $rows = Db::fetchAll($pdo, "SELECT * FROM fee_types {$where} ORDER BY academic_year DESC, name", $values);
            return ['status' => 200, 'json' => ['fees' => array_map([Helpers::class, 'normalizeFee'], $rows)]];
        }];

        $routes[] = ['POST', '#^/api/finance/fees$#', static function (array $req) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'finance']);
            $body = $req['body'];

            $year = Helpers::assertAcademicYear($body['academicYear'] ?? null);
            $classLevel = !empty($body['classLevel']) ? Domain::cleanText($body['classLevel'], 80, 'Tingkatan kelas') : null;
            $name = (string) Domain::cleanText($body['name'] ?? null, 120, 'Nama biaya', false);
            $amount = self::parseIntValue($body['amount'] ?? null);
            if ($amount === null || $amount < 0) {
                throw new ApiError(400, 'Nominal harus berupa bilangan bulat positif.');
            }
            $dueDate = !empty($body['dueDate']) ? Domain::validateIsoDate($body['dueDate'], 'Jatuh tempo') : null;
            $note = Domain::cleanText($body['note'] ?? null, 1000, 'Catatan');

            $siblingDiscountPercent = 0;
            if (array_key_exists('siblingDiscountPercent', $body) && $body['siblingDiscountPercent'] !== null) {
                $parsedDisc = self::parseIntValue($body['siblingDiscountPercent']);
                if ($parsedDisc === null || $parsedDisc < 0 || $parsedDisc > 100) {
                    throw new ApiError(400, 'Diskon saudara untuk jenis biaya harus berupa persentase 0 sampai 100.');
                }
                $siblingDiscountPercent = $parsedDisc;
            }

            if (array_key_exists('applyToCurrentStudents', $body) && !is_bool($body['applyToCurrentStudents'])) {
                throw new ApiError(400, 'Pilihan pembuatan tagihan santri tidak valid.');
            }
            $applyToCurrent = ($body['applyToCurrentStudents'] ?? false) === true;

            $fee = Db::transaction($pdo, static function (PDO $db) use (
                $auth, $year, $classLevel, $name, $amount, $dueDate, $note, $siblingDiscountPercent, $applyToCurrent
            ): array {
                $id = Uuid::v4();
                ChangeLog::track($db, 'fee_types', ['id' => $id]);
                ChangeLog::track($db, 'student_charges', ['fee_type_id' => $id]);
                Db::query(
                    $db,
                    'INSERT INTO fee_types(
                       id, academic_year, class_level, name, amount, due_date, note,
                       sibling_discount_eligible, sibling_discount_percent, created_by
                     ) VALUES (?,?,?,?,?,?,?,?,?,?)',
                    [
                        $id, $year, $classLevel, $name, $amount, $dueDate, $note,
                        $siblingDiscountPercent > 0 ? 1 : 0, $siblingDiscountPercent, $auth['user']['id'],
                    ]
                );
                $created = Db::fetchOne($db, 'SELECT * FROM fee_types WHERE id = ?', [$id]);

                $chargesCreated = 0;
                if ($applyToCurrent) {
                    $stats = self::createChargesForFee($db, $created, $auth['user']['id']);
                    $chargesCreated = $stats['chargesCreated'];
                }
                Helpers::audit($db, $auth, 'create', 'fee_type', $id, ['chargesCreated' => $chargesCreated]);
                $normalized = Helpers::normalizeFee($created);
                $normalized['chargesCreated'] = $chargesCreated;
                return $normalized;
            });

            return ['status' => 201, 'json' => ['fee' => $fee]];
        }];

        $routes[] = ['POST', '#^/api/finance/fees/([^/]+)/charges$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'finance']);
            $feeId = $params[0];
            $studentId = (string) Domain::cleanText($req['body']['studentId'] ?? null, 36, 'ID santri', false);

            $charge = Db::transaction($pdo, static function (PDO $db) use ($auth, $feeId, $studentId): array {
                $fee = Db::fetchOne($db, 'SELECT * FROM fee_types WHERE id = ? AND is_active = 1 FOR UPDATE', [$feeId]);
                if ($fee === null) {
                    throw new ApiError(404, 'Tarif aktif tidak ditemukan.');
                }
                $student = Db::fetchOne(
                    $db,
                    "SELECT id, class_level, entry_gregorian, created_at FROM students WHERE id = ? AND status = 'santri' AND archived_at IS NULL FOR UPDATE",
                    [$studentId]
                );
                if ($student === null) {
                    throw new ApiError(404, 'Santri aktif tidak ditemukan.');
                }
                if ($fee['class_level'] !== null && $fee['class_level'] !== $student['class_level']) {
                    throw new ApiError(400, 'Tarif ini tidak berlaku untuk tingkatan kelas santri tersebut.');
                }

                $discountPercent = 0;
                if ((int) $fee['sibling_discount_percent'] > 0) {
                    $familyRow = Db::fetchOne($db, 'SELECT family_id FROM student_family_members WHERE student_id = ?', [$studentId]);
                    if ($familyRow !== null) {
                        $older = Db::fetchOne(
                            $db,
                            "SELECT COUNT(*) AS count
                             FROM student_family_members fm
                             JOIN students s ON s.id = fm.student_id
                             WHERE fm.family_id = ? AND s.status = 'santri' AND s.archived_at IS NULL
                               AND (
                                 s.entry_gregorian < ?
                                 OR (s.entry_gregorian = ? AND s.created_at < ?)
                                 OR (s.entry_gregorian = ? AND s.created_at = ? AND s.id < ?)
                               )",
                            [
                                $familyRow['family_id'],
                                $student['entry_gregorian'],
                                $student['entry_gregorian'],
                                $student['created_at'],
                                $student['entry_gregorian'],
                                $student['created_at'],
                                $student['id'],
                            ]
                        );
                        if ((int) ($older['count'] ?? 0) > 0) {
                            $discountPercent = (int) $fee['sibling_discount_percent'];
                        }
                    }
                }

                $existing = Db::fetchOne(
                    $db,
                    'SELECT id FROM student_charges WHERE fee_type_id = ? AND student_id = ?',
                    [$fee['id'], $student['id']]
                );
                if ($existing !== null) {
                    throw new ApiError(409, 'Tagihan untuk santri ini sudah dibuat dari tarif tersebut.');
                }

                $amount = (int) $fee['amount'];
                $amountDue = (int) round($amount * (100 - $discountPercent) / 100.0);
                $chargeId = Uuid::v4();
                ChangeLog::track($db, 'student_charges', ['id' => $chargeId]);

                Db::query(
                    $db,
                    'INSERT INTO student_charges(
                       id, fee_type_id, student_id, base_amount, amount_due, sibling_discount_percent,
                       due_date, created_by
                     ) VALUES (?,?,?,?,?,?,?,?)',
                    [$chargeId, $fee['id'], $student['id'], $amount, $amountDue, $discountPercent, $fee['due_date'], $auth['user']['id']]
                );
                Helpers::audit($db, $auth, 'create', 'student_charge', $chargeId, [
                    'feeTypeId' => $fee['id'],
                    'studentId' => $student['id'],
                    'siblingDiscountPercent' => $discountPercent,
                ]);
                $created = Db::fetchOne($db, 'SELECT * FROM student_charges WHERE id = ?', [$chargeId]);
                return Helpers::normalizeCharge($created);
            });

            return ['status' => 201, 'json' => ['charge' => $charge]];
        }];

        $routes[] = ['POST', '#^/api/finance/fees/([^/]+)/charges/all$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'finance']);
            $feeId = $params[0];

            $result = Db::transaction($pdo, static function (PDO $db) use ($auth, $feeId): array {
                $fee = Db::fetchOne($db, 'SELECT * FROM fee_types WHERE id = ? AND is_active = 1 FOR UPDATE', [$feeId]);
                if ($fee === null) {
                    throw new ApiError(404, 'Tarif aktif tidak ditemukan.');
                }
                ChangeLog::track($db, 'student_charges', ['fee_type_id' => $fee['id']]);
                $stats = self::createChargesForFee($db, $fee, $auth['user']['id']);
                Helpers::audit($db, $auth, 'bulk_create_charges', 'fee_type', $fee['id'], [
                    'academicYear' => $fee['academic_year'],
                    'feeName' => $fee['name'],
                    'classLevel' => $fee['class_level'],
                    'chargesCreated' => $stats['chargesCreated'],
                    'skippedExisting' => $stats['skippedExisting'],
                ]);
                return [
                    'feeId' => $fee['id'],
                    'feeName' => $fee['name'],
                    'academicYear' => $fee['academic_year'],
                    'chargesCreated' => $stats['chargesCreated'],
                    'skippedExisting' => $stats['skippedExisting'],
                ];
            });

            return ['status' => 201, 'json' => $result];
        }];

        $routes[] = ['PATCH', '#^/api/finance/fees/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'finance']);
            $feeId = $params[0];
            $body = $req['body'];

            $fee = Db::transaction($pdo, static function (PDO $db) use ($auth, $feeId, $body): array {
                $existing = Db::fetchOne($db, 'SELECT * FROM fee_types WHERE id = ? FOR UPDATE', [$feeId]);
                if ($existing === null) {
                    throw new ApiError(404, 'Jenis biaya tidak ditemukan.');
                }
                ChangeLog::track($db, 'fee_types', ['id' => $feeId]);
                $name = array_key_exists('name', $body)
                    ? (string) Domain::cleanText($body['name'], 120, 'Nama biaya', false)
                    : $existing['name'];
                $amount = array_key_exists('amount', $body)
                    ? self::parseIntValue($body['amount'])
                    : (int) $existing['amount'];
                if ($amount === null || $amount < 0) {
                    throw new ApiError(400, 'Nominal harus berupa bilangan bulat positif.');
                }
                $dueDate = array_key_exists('dueDate', $body)
                    ? (!empty($body['dueDate']) ? Domain::validateIsoDate($body['dueDate'], 'Jatuh tempo') : null)
                    : $existing['due_date'];
                $note = array_key_exists('note', $body)
                    ? Domain::cleanText($body['note'], 1000, 'Catatan')
                    : $existing['note'];
                $siblingDiscountPercent = array_key_exists('siblingDiscountPercent', $body)
                    ? self::parseIntValue($body['siblingDiscountPercent'])
                    : (int) $existing['sibling_discount_percent'];
                if ($siblingDiscountPercent === null || $siblingDiscountPercent < 0 || $siblingDiscountPercent > 100) {
                    throw new ApiError(400, 'Diskon saudara untuk jenis biaya harus berupa persentase 0 sampai 100.');
                }
                $isActive = array_key_exists('isActive', $body)
                    ? $body['isActive']
                    : ((int) $existing['is_active'] === 1);
                if (!is_bool($isActive)) {
                    throw new ApiError(400, 'Status aktif harus berupa boolean.');
                }

                Db::query(
                    $db,
                    'UPDATE fee_types SET name = ?, amount = ?, due_date = ?, note = ?,
                     sibling_discount_percent = ?, sibling_discount_eligible = ?,
                     is_active = ?, updated_at = NOW(3) WHERE id = ?',
                    [
                        $name, $amount, $dueDate, $note,
                        $siblingDiscountPercent, $siblingDiscountPercent > 0 ? 1 : 0,
                        $isActive ? 1 : 0, $existing['id'],
                    ]
                );
                $updated = Db::fetchOne($db, 'SELECT * FROM fee_types WHERE id = ?', [$existing['id']]);
                Helpers::audit($db, $auth, 'update', 'fee_type', $existing['id']);
                return Helpers::normalizeFee($updated);
            });

            return ['status' => 200, 'json' => ['fee' => $fee]];
        }];

        $routes[] = ['GET', '#^/api/finance/charge-report$#', static function (array $req) use ($pdo): array {
            Auth::requireRoles($req['auth'], ['superadmin', 'finance']);
            $query = $req['query'];

            $academicYear = !empty($query['academicYear']) ? (string) $query['academicYear'] : null;
            if ($academicYear !== null && !Domain::validAcademicYear($academicYear)) {
                throw new ApiError(400, 'Tahun ajaran tidak valid.');
            }
            $feeTypeId = !empty($query['feeTypeId']) ? Domain::cleanText((string) $query['feeTypeId'], 36, 'ID tarif') : null;
            if ($feeTypeId !== null) {
                $feeRow = Db::fetchOne($pdo, 'SELECT academic_year, class_level FROM fee_types WHERE id = ?', [$feeTypeId]);
                if ($feeRow === null) {
                    throw new ApiError(404, 'Tarif tidak ditemukan.');
                }
                if ($academicYear !== null && $feeRow['academic_year'] !== $academicYear) {
                    throw new ApiError(400, 'Tarif tidak termasuk dalam tahun ajaran yang dipilih.');
                }
            }

            $classLevel = !empty($query['classLevel']) ? Domain::cleanText((string) $query['classLevel'], 80, 'Kelas') : null;
            $room = !empty($query['room']) ? Domain::cleanText((string) $query['room'], 120, 'Kamar') : null;
            $search = !empty($query['q']) ? Domain::cleanText((string) $query['q'], 100, 'Pencarian') : null;
            $paymentStatus = !empty($query['status']) ? (string) $query['status'] : null;
            if ($paymentStatus !== null && !in_array($paymentStatus, ['paid', 'unpaid', 'partial', 'unbilled'], true)) {
                throw new ApiError(400, 'Filter status pembayaran tidak valid.');
            }
            $limit = min(100, max(1, (int) ($query['limit'] ?? 50)));
            $offset = max(0, (int) ($query['offset'] ?? 0));

            $rows = Db::fetchAll(
                $pdo,
                "WITH charge_totals AS (
                   SELECT s.id, s.nis, s.name, s.class_level, s.class_section, s.room,
                     COUNT(c.id) AS charge_count,
                     COALESCE(SUM(c.amount_due), 0) AS amount_due,
                     COALESCE(SUM(c.amount_waived), 0) AS amount_waived,
                     COALESCE(SUM(p.amount_paid), 0) AS amount_paid,
                     COALESCE(SUM(GREATEST(c.amount_due - c.amount_waived - COALESCE(p.amount_paid, 0), 0)), 0) AS amount_remaining
                   FROM students s
                   LEFT JOIN student_charges c ON c.student_id = s.id
                     AND c.fee_type_id IN (
                       SELECT f.id FROM fee_types f
                       WHERE (? IS NULL OR f.academic_year = ?)
                         AND (? IS NULL OR f.id = ?)
                     )
                   LEFT JOIN (
                     SELECT charge_id, SUM(amount) AS amount_paid
                     FROM payments WHERE voided_at IS NULL GROUP BY charge_id
                   ) p ON p.charge_id = c.id
                   WHERE s.status = 'santri' AND s.archived_at IS NULL
                     AND (? IS NULL OR EXISTS (
                       SELECT 1 FROM fee_types scoped_fee
                       WHERE scoped_fee.id = ? AND (scoped_fee.class_level IS NULL OR scoped_fee.class_level = s.class_level)
                     ))
                   GROUP BY s.id, s.nis, s.name, s.class_level, s.class_section, s.room
                 ), report_rows AS (
                   SELECT *, CASE
                     WHEN charge_count = 0 THEN 'unbilled'
                     WHEN amount_remaining = 0 THEN 'paid'
                     WHEN amount_paid > 0 THEN 'partial'
                     ELSE 'unpaid'
                   END AS payment_status
                   FROM charge_totals
                 )
                 SELECT *, COUNT(*) OVER() AS total_count
                 FROM report_rows
                 WHERE (? IS NULL OR class_level = ?)
                   AND (? IS NULL OR room = ?)
                   AND (? IS NULL OR name LIKE CONCAT('%', ?, '%') OR nis LIKE CONCAT('%', ?, '%'))
                   AND (? IS NULL OR payment_status = ?)
                 ORDER BY name, nis
                 LIMIT ? OFFSET ?",
                [
                    $academicYear, $academicYear,
                    $feeTypeId, $feeTypeId,
                    $feeTypeId, $feeTypeId,
                    $classLevel, $classLevel,
                    $room, $room,
                    $search, $search, $search,
                    $paymentStatus, $paymentStatus,
                    $limit, $offset,
                ]
            );

            $total = isset($rows[0]['total_count']) ? (int) $rows[0]['total_count'] : 0;
            $students = array_map(static function (array $r): array {
                $r['charge_count'] = (int) $r['charge_count'];
                $r['amount_due'] = (int) $r['amount_due'];
                $r['amount_waived'] = (int) $r['amount_waived'];
                $r['amount_paid'] = (int) $r['amount_paid'];
                $r['amount_remaining'] = (int) $r['amount_remaining'];
                $r['total_count'] = (int) $r['total_count'];
                return $r;
            }, $rows);

            return [
                'status' => 200,
                'json' => ['students' => $students, 'total' => $total, 'limit' => $limit, 'offset' => $offset],
            ];
        }];

        $routes[] = ['GET', '#^/api/finance/students/([^/]+)/charges$#', static function (array $req, array $params) use ($pdo): array {
            Auth::requireRoles($req['auth'], ['superadmin', 'finance']);
            $rows = Db::fetchAll(
                $pdo,
                'SELECT c.*, f.name AS fee_name, f.academic_year,
                   COALESCE(SUM(p.amount), 0) AS amount_paid
                 FROM student_charges c
                 JOIN fee_types f ON f.id = c.fee_type_id
                 LEFT JOIN payments p ON p.charge_id = c.id AND p.voided_at IS NULL
                 WHERE c.student_id = ?
                 GROUP BY c.id, f.name, f.academic_year
                 ORDER BY f.academic_year DESC, f.name',
                [$params[0]]
            );
            $charges = array_map(static function (array $r): array {
                $r = Helpers::normalizeCharge($r);
                $r['amount_paid'] = (int) $r['amount_paid'];
                return $r;
            }, $rows);
            return ['status' => 200, 'json' => ['charges' => $charges]];
        }];

        $routes[] = ['PATCH', '#^/api/finance/charges/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'finance']);
            $chargeId = $params[0];
            $body = $req['body'];

            $charge = Db::transaction($pdo, static function (PDO $db) use ($auth, $chargeId, $body): array {
                $existing = Db::fetchOne($db, 'SELECT * FROM student_charges WHERE id = ? FOR UPDATE', [$chargeId]);
                if ($existing === null) {
                    throw new ApiError(404, 'Tagihan tidak ditemukan.');
                }

                $amountDue = array_key_exists('amountDue', $body)
                    ? self::parseIntValue($body['amountDue'])
                    : (int) $existing['amount_due'];
                if ($amountDue === null || $amountDue < 0) {
                    throw new ApiError(400, 'Nominal tagihan khusus harus berupa bilangan bulat nol atau lebih.');
                }

                $manualOverride = array_key_exists('amountDue', $body)
                    ? true
                    : ((int) $existing['manual_override'] === 1);

                $adjustmentReason = array_key_exists('adjustmentReason', $body)
                    ? Domain::cleanText($body['adjustmentReason'], 500, 'Alasan perubahan nominal', false)
                    : $existing['adjustment_reason'];
                if (array_key_exists('amountDue', $body) && empty($adjustmentReason)) {
                    throw new ApiError(400, 'Tuliskan alasan untuk nominal tagihan khusus.');
                }

                $amountWaived = array_key_exists('amountWaived', $body)
                    ? self::parseIntValue($body['amountWaived'])
                    : (int) $existing['amount_waived'];
                if ($amountWaived === null || $amountWaived < 0 || $amountWaived > $amountDue) {
                    throw new ApiError(400, 'Potongan harus berada di antara 0 dan nominal tagihan.');
                }

                $paidRow = Db::fetchOne($db, 'SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE charge_id = ? AND voided_at IS NULL', [$existing['id']]);
                if ($amountWaived + (int) ($paidRow['total'] ?? 0) > $amountDue) {
                    throw new ApiError(400, 'Potongan dan pembayaran yang tercatat melebihi tagihan.');
                }

                $dueDate = array_key_exists('dueDate', $body)
                    ? (!empty($body['dueDate']) ? Domain::validateIsoDate($body['dueDate'], 'Jatuh tempo') : null)
                    : $existing['due_date'];
                $note = array_key_exists('note', $body)
                    ? Domain::cleanText($body['note'], 1000, 'Catatan')
                    : $existing['note'];

                ChangeLog::track($db, 'student_charges', ['id' => $chargeId]);
                Db::query(
                    $db,
                    'UPDATE student_charges SET amount_due = ?, amount_waived = ?, due_date = ?,
                     note = ?, manual_override = ?, adjustment_reason = ?
                     WHERE id = ?',
                    [$amountDue, $amountWaived, $dueDate, $note, $manualOverride ? 1 : 0, $adjustmentReason, $existing['id']]
                );
                Helpers::audit($db, $auth, 'update', 'student_charge', $existing['id'], [
                    'manualOverride' => $manualOverride,
                    'adjustmentReason' => $adjustmentReason,
                ]);
                $updated = Db::fetchOne($db, 'SELECT * FROM student_charges WHERE id = ?', [$existing['id']]);
                return Helpers::normalizeCharge($updated);
            });

            return ['status' => 200, 'json' => ['charge' => $charge]];
        }];

        $routes[] = ['POST', '#^/api/finance/charges/([^/]+)/payments$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'finance']);
            $chargeId = $params[0];
            $body = $req['body'];

            $amount = self::parseIntValue($body['amount'] ?? null);
            if ($amount === null || $amount <= 0) {
                throw new ApiError(400, 'Nominal pembayaran harus berupa bilangan bulat lebih besar dari nol.');
            }
            $note = Domain::cleanText($body['note'] ?? null, 500, 'Catatan');

            $payment = Db::transaction($pdo, static function (PDO $db) use ($auth, $chargeId, $amount, $note): array {
                $found = Db::fetchOne($db, 'SELECT * FROM student_charges WHERE id = ? FOR UPDATE', [$chargeId]);
                if ($found === null) {
                    throw new ApiError(404, 'Tagihan tidak ditemukan.');
                }
                $paid = Db::fetchOne($db, 'SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE charge_id = ? AND voided_at IS NULL', [$chargeId]);
                $outstanding = (int) $found['amount_due'] - (int) $found['amount_waived'] - (int) ($paid['total'] ?? 0);
                if ($amount > $outstanding) {
                    throw new ApiError(400, 'Pembayaran melebihi sisa tagihan.');
                }

                $paymentId = Uuid::v4();
                ChangeLog::track($db, 'payments', ['id' => $paymentId]);
                $receiptNumber = 'PP-' . gmdate('Ymd') . '-' . strtoupper(substr($paymentId, 0, 8));
                Db::query(
                    $db,
                    'INSERT INTO payments(id, charge_id, receipt_number, amount, note, recorded_by)
                     VALUES (?,?,?,?,?,?)',
                    [$paymentId, $chargeId, $receiptNumber, $amount, $note, $auth['user']['id']]
                );
                Helpers::audit($db, $auth, 'create', 'payment', $paymentId);
                $row = Db::fetchOne($db, 'SELECT * FROM payments WHERE id = ?', [$paymentId]);
                return Helpers::normalizeTimestampFields($row, ['paid_at', 'created_at']);
            });

            return ['status' => 201, 'json' => ['payment' => $payment]];
        }];

        $routes[] = ['GET', '#^/api/finance/charges/([^/]+)/payments$#', static function (array $req, array $params) use ($pdo): array {
            Auth::requireRoles($req['auth'], ['superadmin', 'finance']);
            $rows = Db::fetchAll(
                $pdo,
                'SELECT p.*, u.display_name AS recorded_by_name
                 FROM payments p LEFT JOIN app_users u ON u.id = p.recorded_by
                 WHERE p.charge_id = ? ORDER BY p.paid_at DESC',
                [$params[0]]
            );
            $payments = array_map(
                static fn (array $r): array => Helpers::normalizeTimestampFields($r, ['paid_at', 'created_at', 'voided_at']),
                $rows
            );
            return ['status' => 200, 'json' => ['payments' => $payments]];
        }];

        $routes[] = ['GET', '#^/api/finance/students/([^/]+)/savings$#', static function (array $req, array $params) use ($pdo): array {
            Auth::requireRoles($req['auth'], ['superadmin', 'finance']);
            $studentId = $params[0];
            $student = Db::fetchOne($pdo, 'SELECT id FROM students WHERE id = ? AND archived_at IS NULL', [$studentId]);
            if ($student === null) {
                throw new ApiError(404, 'Data santri tidak ditemukan.');
            }
            $txRows = Db::fetchAll(
                $pdo,
                'SELECT t.*, u.display_name AS recorded_by_name
                 FROM savings_transactions t
                 LEFT JOIN app_users u ON u.id = t.recorded_by
                 WHERE t.student_id = ?
                 ORDER BY t.created_at DESC
                 LIMIT 200',
                [$studentId]
            );
            $transactions = array_map(
                static fn (array $r): array => Helpers::normalizeTimestampFields($r, ['created_at']),
                $txRows
            );
            return [
                'status' => 200,
                'json' => ['transactions' => $transactions, 'balance' => Helpers::savingsBalance($pdo, $studentId)],
            ];
        }];

        $routes[] = ['POST', '#^/api/finance/students/([^/]+)/savings$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'finance']);
            $studentId = $params[0];
            $body = $req['body'];

            $type = Helpers::assertEnum($body['type'] ?? null, ['deposit', 'withdrawal'], 'Jenis transaksi tabungan');
            $amount = self::parseIntValue($body['amount'] ?? null);
            if ($amount === null || $amount <= 0) {
                throw new ApiError(400, 'Nominal transaksi harus berupa bilangan bulat lebih besar dari nol.');
            }
            $description = (string) Domain::cleanText($body['description'] ?? null, 250, 'Keterangan transaksi', false);

            $txResult = Db::transaction($pdo, static function (PDO $db) use ($auth, $studentId, $type, $amount, $description): array {
                $student = Db::fetchOne($db, 'SELECT id FROM students WHERE id = ? AND archived_at IS NULL FOR UPDATE', [$studentId]);
                if ($student === null) {
                    throw new ApiError(404, 'Data santri tidak ditemukan.');
                }
                $balance = Helpers::savingsBalance($db, $studentId);
                if ($type === 'withdrawal' && $amount > $balance) {
                    throw new ApiError(400, 'Saldo tabungan tidak cukup untuk penarikan ini.');
                }

                $txId = Uuid::v4();
                ChangeLog::track($db, 'savings_transactions', ['id' => $txId]);
                Db::query(
                    $db,
                    'INSERT INTO savings_transactions(id, student_id, transaction_type, amount, description, recorded_by)
                     VALUES (?,?,?,?,?,?)',
                    [$txId, $studentId, $type, $amount, $description, $auth['user']['id']]
                );
                $newBalance = $balance + ($type === 'deposit' ? $amount : -$amount);
                Helpers::audit($db, $auth, 'create', 'savings_transaction', $txId, [
                    'type' => $type,
                    'amount' => $amount,
                    'newBalance' => $newBalance,
                ]);
                $row = Db::fetchOne($db, 'SELECT * FROM savings_transactions WHERE id = ?', [$txId]);
                return [
                    'transaction' => Helpers::normalizeTimestampFields($row, ['created_at']),
                    'balance' => $newBalance,
                ];
            });

            return ['status' => 201, 'json' => $txResult];
        }];

        $routes[] = ['GET', '#^/api/finance/students/([^/]+)/qr$#', static function (array $req, array $params) use ($pdo): array {
            Auth::requireRoles($req['auth'], ['superadmin', 'finance', 'secretary']);
            $row = Db::fetchOne(
                $pdo,
                "SELECT nis FROM students WHERE id = ? AND status = 'santri' AND archived_at IS NULL",
                [$params[0]]
            );
            if ($row === null) {
                throw new ApiError(404, 'Santri aktif tidak ditemukan.');
            }
            $svg = QrCode::toSvg($row['nis'], 240, 2);
            return [
                'status' => 200,
                'raw' => $svg,
                'headers' => ['Content-Type' => 'image/svg+xml; charset=utf-8'],
            ];
        }];

        $routes[] = ['POST', '#^/api/finance/students/([^/]+)/pin-activation$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'finance']);
            $studentId = $params[0];

            $activationCode = bin2hex(random_bytes(24));
            $activationHash = Auth::hashToken($activationCode);
            $expiresTs = time() + 12 * 3600;
            $expiresDb = gmdate('Y-m-d H:i:s.000', $expiresTs);
            $expiresIso = gmdate('Y-m-d\TH:i:s.000\Z', $expiresTs);

            Db::transaction($pdo, static function (PDO $db) use ($auth, $studentId, $activationHash, $expiresDb): void {
                $student = Db::fetchOne(
                    $db,
                    "SELECT id FROM students WHERE id = ? AND status = 'santri' AND archived_at IS NULL FOR UPDATE",
                    [$studentId]
                );
                if ($student === null) {
                    throw new ApiError(404, 'Santri aktif tidak ditemukan.');
                }
                Db::query(
                    $db,
                    'INSERT INTO student_security(
                       student_id, pin_hash, pin_activation_hash, pin_activation_expires_at,
                       failed_pin_attempts, pin_locked_until, updated_at
                     ) VALUES (?,NULL,?,?,0,NULL,NOW(3))
                     ON DUPLICATE KEY UPDATE
                       pin_hash = NULL,
                       pin_activation_hash = VALUES(pin_activation_hash),
                       pin_activation_expires_at = VALUES(pin_activation_expires_at),
                       failed_pin_attempts = 0,
                       pin_locked_until = NULL,
                       updated_at = NOW(3)',
                    [$studentId, $activationHash, $expiresDb]
                );
                Helpers::audit($db, $auth, 'issue_pin_activation', 'student', $studentId);
            });

            return [
                'status' => 201,
                'json' => [
                    'activationCode' => $activationCode,
                    'expiresAt' => $expiresIso,
                    'message' => 'Berikan kode ini langsung kepada santri. Kode hanya ditampilkan sekali.',
                ],
            ];
        }];

        $routes[] = ['POST', '#^/api/student/pin/setup$#', static function (array $req) use ($pdo): array {
            RateLimiter::check(
                $pdo,
                'pin_setup',
                Helpers::getClientIp(),
                8,
                15 * 60,
                'Terlalu banyak percobaan mengatur PIN. Silakan coba kembali nanti.'
            );

            $body = $req['body'];
            $nis = (string) Domain::cleanText($body['nis'] ?? null, 14, 'Nomor induk', false);
            $activationCode = (string) Domain::cleanText($body['activationCode'] ?? null, 100, 'Kode aktivasi', false);
            $pin = $body['pin'] ?? null;

            if (!preg_match('/^[a-f0-9]{48}$/', $activationCode) || !is_string($pin) || !preg_match('/^[0-9]{6}$/', $pin)) {
                throw new ApiError(400, 'Kode aktivasi atau PIN tidak sesuai format.');
            }

            $setupOk = Db::transaction($pdo, static function (PDO $db) use ($nis, $activationCode, $pin): bool {
                $row = Db::fetchOne(
                    $db,
                    "SELECT s.id, ss.pin_activation_hash, ss.pin_activation_expires_at,
                       ss.failed_pin_attempts, ss.pin_locked_until
                     FROM students s
                     JOIN student_security ss ON ss.student_id = s.id
                     WHERE s.nis = ? AND s.status = 'santri' AND s.archived_at IS NULL
                     FOR UPDATE",
                    [$nis]
                );
                if ($row === null) {
                    return false;
                }
                if ($row['pin_locked_until'] !== null) {
                    $lockTs = strtotime($row['pin_locked_until'] . ' UTC');
                    if ($lockTs !== false && $lockTs > time()) {
                        return false;
                    }
                }

                $suppliedHash = Auth::hashToken($activationCode);
                $storedHash = trim((string) ($row['pin_activation_hash'] ?? ''));
                $matches = strlen($storedHash) === 64 && hash_equals($storedHash, $suppliedHash);
                $expTs = $row['pin_activation_expires_at'] !== null ? strtotime($row['pin_activation_expires_at'] . ' UTC') : false;
                $notExpired = $expTs !== false && $expTs > time();

                if (!$matches || !$notExpired) {
                    Db::query(
                        $db,
                        'UPDATE student_security SET
                           failed_pin_attempts = failed_pin_attempts + 1,
                           pin_locked_until = CASE
                             WHEN failed_pin_attempts + 1 >= 5 THEN DATE_ADD(NOW(3), INTERVAL 15 MINUTE)
                             ELSE pin_locked_until
                           END,
                           updated_at = NOW(3)
                         WHERE student_id = ?',
                        [$row['id']]
                    );
                    return false;
                }

                $pinHash = password_hash($pin, PASSWORD_BCRYPT, ['cost' => 12]);
                Db::query(
                    $db,
                    'UPDATE student_security SET pin_hash = ?, pin_activation_hash = NULL,
                       pin_activation_expires_at = NULL, failed_pin_attempts = 0,
                       pin_locked_until = NULL, pin_changed_at = NOW(3), updated_at = NOW(3)
                     WHERE student_id = ?',
                    [$pinHash, $row['id']]
                );
                Helpers::audit($db, null, 'set_student_pin', 'student', $row['id']);
                return true;
            });

            if (!$setupOk) {
                throw new ApiError(400, 'NIS atau kode aktivasi tidak valid atau sudah kedaluwarsa.');
            }
            return ['status' => 204];
        }];

        $routes[] = ['POST', '#^/api/finance/cooperative/purchases$#', static function (array $req) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'finance']);
            RateLimiter::check(
                $pdo,
                'coop_purchase',
                Helpers::getClientIp(),
                30,
                15 * 60,
                'Terlalu banyak percobaan transaksi. Silakan coba kembali nanti.'
            );

            $body = $req['body'];
            $nis = (string) Domain::cleanText($body['nis'] ?? null, 14, 'Nomor induk', false);
            $pin = $body['pin'] ?? null;
            $amount = self::parseIntValue($body['amount'] ?? null);
            $description = (string) Domain::cleanText($body['description'] ?? null, 250, 'Nama barang', false);

            if (!is_string($pin) || !preg_match('/^[0-9]{6}$/', $pin)) {
                throw new ApiError(400, 'PIN harus terdiri dari enam angka.');
            }
            if ($amount === null || $amount <= 0) {
                throw new ApiError(400, 'Nominal pembelian harus berupa bilangan bulat lebih besar dari nol.');
            }

            $purchase = Db::transaction($pdo, static function (PDO $db) use ($auth, $nis, $pin, $amount, $description): array {
                $student = Db::fetchOne(
                    $db,
                    "SELECT id, name FROM students WHERE nis = ? AND status = 'santri' AND archived_at IS NULL FOR UPDATE",
                    [$nis]
                );
                if ($student === null) {
                    return ['error' => 'NIS atau PIN tidak valid.'];
                }
                $security = Db::fetchOne(
                    $db,
                    'SELECT pin_hash, failed_pin_attempts, pin_locked_until FROM student_security WHERE student_id = ? FOR UPDATE',
                    [$student['id']]
                );
                if ($security === null || empty($security['pin_hash'])) {
                    return ['error' => 'PIN santri belum diaktifkan.'];
                }
                if ($security['pin_locked_until'] !== null) {
                    $lockTs = strtotime($security['pin_locked_until'] . ' UTC');
                    if ($lockTs !== false && $lockTs > time()) {
                        return ['error' => 'PIN terkunci sementara. Hubungi petugas keuangan.'];
                    }
                }
                if (!password_verify($pin, $security['pin_hash'])) {
                    Db::query(
                        $db,
                        'UPDATE student_security SET
                           failed_pin_attempts = failed_pin_attempts + 1,
                           pin_locked_until = CASE
                             WHEN failed_pin_attempts + 1 >= 5 THEN DATE_ADD(NOW(3), INTERVAL 15 MINUTE)
                             ELSE pin_locked_until
                           END,
                           updated_at = NOW(3)
                         WHERE student_id = ?',
                        [$student['id']]
                    );
                    return ['error' => 'NIS atau PIN tidak valid.'];
                }

                $balance = Helpers::savingsBalance($db, $student['id']);
                if ($amount > $balance) {
                    return ['error' => 'Saldo tabungan tidak cukup.'];
                }

                $txId = Uuid::v4();
                ChangeLog::track($db, 'savings_transactions', ['id' => $txId]);
                $receiptNumber = 'KP-' . gmdate('Ymd') . '-' . strtoupper(substr($txId, 0, 8));
                Db::query(
                    $db,
                    "INSERT INTO savings_transactions(
                       id, student_id, transaction_type, amount, description, receipt_number, recorded_by
                     ) VALUES (?, ?, 'cooperative_purchase', ?, ?, ?, ?)",
                    [$txId, $student['id'], $amount, $description, $receiptNumber, $auth['user']['id']]
                );
                Db::query(
                    $db,
                    'UPDATE student_security SET failed_pin_attempts = 0,
                       pin_locked_until = NULL, updated_at = NOW(3) WHERE student_id = ?',
                    [$student['id']]
                );
                $newBalance = $balance - $amount;
                Helpers::audit($db, $auth, 'cooperative_purchase', 'student', $student['id'], [
                    'amount' => $amount,
                    'receiptNumber' => $receiptNumber,
                    'newBalance' => $newBalance,
                ]);
                $txRow = Db::fetchOne($db, 'SELECT * FROM savings_transactions WHERE id = ?', [$txId]);
                return [
                    'transaction' => Helpers::normalizeTimestampFields($txRow, ['created_at']),
                    'studentName' => $student['name'],
                    'balance' => $newBalance,
                ];
            });

            if (isset($purchase['error'])) {
                throw new ApiError(400, $purchase['error']);
            }
            return ['status' => 201, 'json' => $purchase];
        }];
    }
}
