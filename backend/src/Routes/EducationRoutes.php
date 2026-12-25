<?php

declare(strict_types=1);

namespace App\Routes;

use App\ApiError;
use App\Auth;
use App\ChangeLog;
use App\Db;
use App\Domain;
use App\Helpers;
use App\Uuid;
use PDO;

final class EducationRoutes
{
    public static function register(array &$routes, PDO $pdo): void
    {
        $routes[] = ['POST', '#^/api/education/promote-class$#', static function (array $req) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'education']);
            $body = $req['body'];

            $gender = Helpers::assertEnum($body['gender'] ?? null, Domain::GENDERS, 'Jenis kelamin');
            $from = (string) Domain::cleanText($body['fromClass'] ?? null, 80, 'Kelas asal', false);
            $academicYear = Helpers::assertAcademicYear($body['academicYear'] ?? null);
            $semester = Helpers::assertSemester($body['semester'] ?? null);
            $exclusions = is_array($body['excludeStudentIds'] ?? null)
                ? array_values(array_unique(array_map('strval', $body['excludeStudentIds'])))
                : [];
            foreach ($exclusions as $exId) {
                if (!Uuid::isValid($exId)) {
                    throw new ApiError(400, 'Daftar pengecualian santri tidak valid.');
                }
            }

            $result = Db::transaction($pdo, static function (PDO $db) use ($auth, $gender, $from, $academicYear, $semester, $exclusions): array {
                $levels = Db::fetchAll(
                    $db,
                    'SELECT name, sort_order FROM class_levels WHERE gender = ? AND is_active = 1 ORDER BY sort_order, name',
                    [$gender]
                );
                $index = -1;
                foreach ($levels as $i => $row) {
                    if ($row['name'] === $from) {
                        $index = $i;
                        break;
                    }
                }
                if ($index < 0 || $index === count($levels) - 1) {
                    throw new ApiError(400, 'Kelas asal atau kelas berikutnya tidak tersedia pada daftar kelas aktif.');
                }
                $to = $levels[$index + 1]['name'];

                $params = [$gender, $from];
                $excludeSql = '';
                if ($exclusions !== []) {
                    $excludeSql = ' AND id NOT IN (' . Db::placeholders(count($exclusions)) . ')';
                    array_push($params, ...$exclusions);
                }

                $eligible = Db::fetchAll(
                    $db,
                    "SELECT id, class_level, class_section, room FROM students
                     WHERE status = 'santri' AND archived_at IS NULL AND gender = ? AND class_level = ?{$excludeSql} FOR UPDATE",
                    $params
                );

                if ($eligible !== []) {
                    $eligibleIds = array_column($eligible, 'id');
                    $alreadyPromoted = Db::fetchOne(
                        $db,
                        'SELECT student_id FROM student_promotions
                         WHERE student_id IN (' . Db::placeholders(count($eligibleIds)) . ')
                           AND academic_year = ? AND semester = ? LIMIT 1',
                        [...$eligibleIds, $academicYear, $semester]
                    );
                    if ($alreadyPromoted !== null) {
                        throw new ApiError(409, 'Sebagian santri sudah pernah dinaikkan pada tahun ajaran dan semester ini.');
                    }
                }

                if ($eligible !== []) {
                    ChangeLog::track($db, 'students', ['id' => $eligibleIds]);
                    ChangeLog::track($db, 'student_promotions', [
                        'student_id' => $eligibleIds, 'academic_year' => $academicYear, 'semester' => $semester,
                    ]);
                }
                foreach ($eligible as $st) {
                    Db::query(
                        $db,
                        'UPDATE students SET class_level = ?, updated_by = ?, updated_at = NOW(3) WHERE id = ?',
                        [$to, $auth['user']['id'], $st['id']]
                    );
                    Db::query(
                        $db,
                        'INSERT INTO student_placement_history(
                           id, student_id, old_class_level, old_class_section, old_room,
                           new_class_level, new_class_section, new_room, changed_by
                         ) VALUES (?,?,?,?,?,?,?,?,?)',
                        [
                            Uuid::v4(), $st['id'], $from, $st['class_section'], $st['room'],
                            $to, $st['class_section'], $st['room'], $auth['user']['id'],
                        ]
                    );
                    Db::query(
                        $db,
                        'INSERT INTO student_promotions(
                           id, student_id, academic_year, semester, from_class, from_section,
                           to_class, to_section, promoted_by
                         ) VALUES (?,?,?,?,?,?,?,?,?)',
                        [
                            Uuid::v4(), $st['id'], $academicYear, $semester, $from,
                            $st['class_section'] ?? '', $to, $st['class_section'] ?? '', $auth['user']['id'],
                        ]
                    );
                }

                Helpers::audit($db, $auth, 'promote_class', 'class_level', $from, [
                    'gender' => $gender,
                    'to' => $to,
                    'promotedCount' => count($eligible),
                    'excludedCount' => count($exclusions),
                    'academicYear' => $academicYear,
                    'semester' => $semester,
                ]);

                return [
                    'from' => $from,
                    'to' => $to,
                    'promotedCount' => count($eligible),
                    'excludedCount' => count($exclusions),
                    'academicYear' => $academicYear,
                    'semester' => $semester,
                ];
            });

            return ['status' => 200, 'json' => $result];
        }];

        $routes[] = ['POST', '#^/api/education/promote-selected$#', static function (array $req) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'education']);
            $body = $req['body'];

            $ids = is_array($body['studentIds'] ?? null)
                ? array_values(array_unique(array_map('strval', $body['studentIds'])))
                : [];
            if ($ids === []) {
                throw new ApiError(400, 'Pilih minimal satu santri untuk dinaikkan kelas.');
            }
            $academicYear = Helpers::assertAcademicYear($body['academicYear'] ?? null);
            $semester = Helpers::assertSemester($body['semester'] ?? null);
            foreach ($ids as $id) {
                if (!Uuid::isValid($id)) {
                    throw new ApiError(400, 'Daftar santri yang dipilih tidak valid.');
                }
            }

            $result = Db::transaction($pdo, static function (PDO $db) use ($auth, $ids, $academicYear, $semester): array {
                $placeholders = Db::placeholders(count($ids));
                $selected = Db::fetchAll(
                    $db,
                    "SELECT id, gender, class_level, class_section, room FROM students
                     WHERE id IN ({$placeholders}) AND status = 'santri' AND archived_at IS NULL FOR UPDATE",
                    $ids
                );
                if (count($selected) !== count($ids)) {
                    throw new ApiError(409, 'Sebagian santri yang dipilih sudah tidak berstatus santri. Muat ulang daftar nilai lalu pilih kembali.');
                }

                $alreadyPromoted = Db::fetchOne(
                    $db,
                    "SELECT student_id FROM student_promotions
                     WHERE student_id IN ({$placeholders}) AND academic_year = ? AND semester = ? LIMIT 1",
                    [...$ids, $academicYear, $semester]
                );
                if ($alreadyPromoted !== null) {
                    throw new ApiError(409, 'Sebagian santri sudah pernah dinaikkan pada tahun ajaran dan semester ini.');
                }

                $levels = Db::fetchAll(
                    $db,
                    'SELECT gender, name, sort_order FROM class_levels WHERE is_active = 1 ORDER BY gender, sort_order, name'
                );
                $levelsByGender = ['male' => [], 'female' => []];
                foreach ($levels as $lvl) {
                    $levelsByGender[$lvl['gender']][] = $lvl;
                }

                $moves = [];
                foreach ($selected as $st) {
                    $seq = $levelsByGender[$st['gender']] ?? [];
                    $idx = -1;
                    foreach ($seq as $i => $lvl) {
                        if ($lvl['name'] === $st['class_level']) {
                            $idx = $i;
                            break;
                        }
                    }
                    if ($idx < 0 || $idx === count($seq) - 1) {
                        $genderLabel = $st['gender'] === 'male' ? 'putra' : 'putri';
                        $clsLabel = !empty($st['class_level']) ? $st['class_level'] : '(kosong)';
                        throw new ApiError(400, "Kelas berikutnya belum diatur untuk {$genderLabel} kelas {$clsLabel}. Periksa urutan kelas di Ringkasan.");
                    }
                    $st['nextClass'] = $seq[$idx + 1]['name'];
                    $moves[] = $st;
                }

                ChangeLog::track($db, 'students', ['id' => $ids]);
                ChangeLog::track($db, 'student_promotions', [
                    'student_id' => $ids, 'academic_year' => $academicYear, 'semester' => $semester,
                ]);
                foreach ($moves as $st) {
                    Db::query(
                        $db,
                        'UPDATE students SET class_level = ?, updated_by = ?, updated_at = NOW(3) WHERE id = ?',
                        [$st['nextClass'], $auth['user']['id'], $st['id']]
                    );
                    Db::query(
                        $db,
                        'INSERT INTO student_placement_history(
                           id, student_id, old_class_level, old_class_section, old_room,
                           new_class_level, new_class_section, new_room, changed_by
                         ) VALUES (?,?,?,?,?,?,?,?,?)',
                        [
                            Uuid::v4(), $st['id'], $st['class_level'], $st['class_section'], $st['room'],
                            $st['nextClass'], $st['class_section'], $st['room'], $auth['user']['id'],
                        ]
                    );
                    Db::query(
                        $db,
                        'INSERT INTO student_promotions(
                           id, student_id, academic_year, semester, from_class, from_section,
                           to_class, to_section, promoted_by
                         ) VALUES (?,?,?,?,?,?,?,?,?)',
                        [
                            Uuid::v4(), $st['id'], $academicYear, $semester, $st['class_level'],
                            $st['class_section'] ?? '', $st['nextClass'], $st['class_section'] ?? '', $auth['user']['id'],
                        ]
                    );
                }

                Helpers::audit($db, $auth, 'promote_selected_students', 'student', null, [
                    'studentIds' => $ids,
                    'promotedCount' => count($moves),
                    'academicYear' => $academicYear,
                    'semester' => $semester,
                ]);

                return ['promotedCount' => count($moves), 'academicYear' => $academicYear, 'semester' => $semester];
            });

            return ['status' => 200, 'json' => $result];
        }];

        $routes[] = ['GET', '#^/api/education/exams$#', static function (array $req) use ($pdo): array {
            Auth::requireRoles($req['auth'], ['superadmin', 'education']);
            $query = $req['query'];
            $conditions = [];
            $values = [];

            if (!empty($query['academicYear'])) {
                $values[] = Helpers::assertAcademicYear($query['academicYear']);
                $conditions[] = 'academic_year = ?';
            }
            if (!empty($query['semester'])) {
                $values[] = Helpers::assertSemester($query['semester']);
                $conditions[] = 'semester = ?';
            }
            if (!empty($query['classLevel'])) {
                $values[] = Domain::cleanText((string) $query['classLevel'], 80, 'Tingkatan kelas');
                $conditions[] = 'class_level = ?';
            }
            if (array_key_exists('classSection', $query)) {
                $values[] = Domain::cleanText((string) $query['classSection'], 80, 'Rombongan kelas') ?? '';
                $conditions[] = 'class_section = ?';
            }

            $where = $conditions !== [] ? 'WHERE ' . implode(' AND ', $conditions) : '';
            $rows = Db::fetchAll($pdo, "SELECT * FROM exams {$where} ORDER BY exam_date, exam_type, subject_name", $values);
            return ['status' => 200, 'json' => ['exams' => array_map([Helpers::class, 'normalizeExam'], $rows)]];
        }];

        $routes[] = ['POST', '#^/api/education/exams$#', static function (array $req) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'education']);
            $body = $req['body'];

            $year = Helpers::assertAcademicYear($body['academicYear'] ?? null);
            $semester = Helpers::assertSemester($body['semester'] ?? null);
            $classLevel = (string) Domain::cleanText($body['classLevel'] ?? null, 80, 'Tingkatan kelas', false);
            $classSection = Domain::cleanText($body['classSection'] ?? '', 80, 'Rombongan kelas') ?? '';
            $examType = (string) Domain::cleanText($body['examType'] ?? null, 80, 'Jenis ujian', false);
            $category = Helpers::assertEnum($body['category'] ?? null, Domain::FAN_CATEGORIES, 'Kategori fan');
            $examDate = (string) Domain::validateIsoDate($body['examDate'] ?? null, 'Tanggal ujian');
            $subjectName = (string) Domain::cleanText($body['subjectName'] ?? null, 120, 'Nama materi', false);
            $legacyName = "{$examType} · {$subjectName}";
            $id = Uuid::v4();

            $exam = Db::transaction($pdo, static function (PDO $db) use (
                $auth, $id, $year, $semester, $classLevel, $classSection,
                $subjectName, $category, $legacyName, $examType, $examDate
            ): array {
                ChangeLog::track($db, 'exams', ['id' => $id]);
                ChangeLog::track($db, 'exam_participants', ['exam_id' => $id]);
                Db::query(
                    $db,
                    'INSERT INTO exams(
                       id, academic_year, semester, class_level, class_section, subject_name,
                       category, name, exam_type, exam_date, created_by
                     ) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
                    [$id, $year, $semester, $classLevel, $classSection, $subjectName, $category, $legacyName, $examType, $examDate, $auth['user']['id']]
                );
                Helpers::snapshotExamParticipants($db, $id, $classLevel, $classSection);
                Helpers::audit($db, $auth, 'create', 'exam', $id);
                $row = Db::fetchOne($db, 'SELECT * FROM exams WHERE id = ?', [$id]);
                return Helpers::normalizeExam($row);
            });

            return ['status' => 201, 'json' => ['exam' => $exam]];
        }];

        $routes[] = ['POST', '#^/api/education/exams/bulk$#', static function (array $req) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'education']);
            $entries = $req['body']['exams'] ?? null;
            if (!is_array($entries) || !array_is_list($entries) || count($entries) < 1 || count($entries) > 1000) {
                throw new ApiError(400, 'Daftar ujian harus berisi 1 sampai 1.000 baris.');
            }

            $prepared = [];
            foreach ($entries as $index => $entry) {
                if (!is_array($entry) || array_is_list($entry)) {
                    $rowNum = $index + 1;
                    throw new ApiError(400, "Data ujian pada baris {$rowNum} tidak valid.");
                }
                $year = Helpers::assertAcademicYear($entry['academicYear'] ?? null);
                $semester = Helpers::assertSemester($entry['semester'] ?? null);
                $classLevel = (string) Domain::cleanText($entry['classLevel'] ?? null, 80, 'Tingkatan kelas', false);
                $classSection = Domain::cleanText($entry['classSection'] ?? '', 80, 'Rombongan kelas') ?? '';
                $examType = (string) Domain::cleanText($entry['examType'] ?? null, 80, 'Jenis ujian', false);
                $category = Helpers::assertEnum($entry['category'] ?? null, Domain::FAN_CATEGORIES, 'Kategori fan');
                $examDate = (string) Domain::validateIsoDate($entry['examDate'] ?? null, 'Tanggal ujian');
                $subjectName = (string) Domain::cleanText($entry['subjectName'] ?? null, 120, 'Nama materi', false);
                $prepared[] = [
                    'year' => $year,
                    'semester' => $semester,
                    'classLevel' => $classLevel,
                    'classSection' => $classSection,
                    'examType' => $examType,
                    'category' => $category,
                    'examDate' => $examDate,
                    'subjectName' => $subjectName,
                    'name' => "{$examType} · {$subjectName}",
                ];
            }

            $createdExams = Db::transaction($pdo, static function (PDO $db) use ($auth, $prepared): array {
                $created = [];
                foreach ($prepared as $entry) {
                    $id = Uuid::v4();
                    ChangeLog::track($db, 'exams', ['id' => $id]);
                    ChangeLog::track($db, 'exam_participants', ['exam_id' => $id]);
                    Db::query(
                        $db,
                        'INSERT INTO exams(
                           id, academic_year, semester, class_level, class_section, subject_name,
                           category, name, exam_type, exam_date, created_by
                         ) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
                        [
                            $id, $entry['year'], $entry['semester'], $entry['classLevel'], $entry['classSection'],
                            $entry['subjectName'], $entry['category'], $entry['name'], $entry['examType'],
                            $entry['examDate'], $auth['user']['id'],
                        ]
                    );
                    Helpers::snapshotExamParticipants($db, $id, $entry['classLevel'], $entry['classSection']);
                    Helpers::audit($db, $auth, 'create', 'exam', $id);
                    $row = Db::fetchOne($db, 'SELECT * FROM exams WHERE id = ?', [$id]);
                    $created[] = Helpers::normalizeExam($row);
                }
                return $created;
            });

            return ['status' => 201, 'json' => ['exams' => $createdExams]];
        }];

        $routes[] = ['PATCH', '#^/api/education/exams/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'education']);
            $examId = $params[0];
            $body = $req['body'];

            $exam = Db::transaction($pdo, static function (PDO $db) use ($auth, $examId, $body): array {
                $existing = Db::fetchOne($db, 'SELECT * FROM exams WHERE id = ? FOR UPDATE', [$examId]);
                if ($existing === null) {
                    throw new ApiError(404, 'Ujian tidak ditemukan.');
                }
                ChangeLog::track($db, 'exams', ['id' => $examId]);
                $examType = array_key_exists('examType', $body)
                    ? (string) Domain::cleanText($body['examType'], 80, 'Jenis ujian', false)
                    : $existing['exam_type'];
                $category = array_key_exists('category', $body)
                    ? Helpers::assertEnum($body['category'], Domain::FAN_CATEGORIES, 'Kategori fan')
                    : $existing['category'];
                $examDate = array_key_exists('examDate', $body)
                    ? (string) Domain::validateIsoDate($body['examDate'], 'Tanggal ujian')
                    : $existing['exam_date'];
                $subjectName = array_key_exists('subjectName', $body)
                    ? (string) Domain::cleanText($body['subjectName'], 120, 'Nama materi', false)
                    : $existing['subject_name'];
                $legacyName = "{$examType} · {$subjectName}";

                Db::query(
                    $db,
                    'UPDATE exams SET name = ?, exam_type = ?, category = ?, exam_date = ?, subject_name = ?, updated_at = NOW(3)
                     WHERE id = ?',
                    [$legacyName, $examType, $category, $examDate, $subjectName, $examId]
                );
                $updated = Db::fetchOne($db, 'SELECT * FROM exams WHERE id = ?', [$examId]);
                Helpers::audit($db, $auth, 'update', 'exam', $examId);
                return Helpers::normalizeExam($updated);
            });

            return ['status' => 200, 'json' => ['exam' => $exam]];
        }];

        $routes[] = ['DELETE', '#^/api/education/exams/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'education']);
            $examId = $params[0];

            $result = Db::transaction($pdo, static function (PDO $db) use ($auth, $examId): array {
                $found = Db::fetchOne($db, 'SELECT id FROM exams WHERE id = ? AND is_scheduled = 1 FOR UPDATE', [$examId]);
                if ($found === null) {
                    throw new ApiError(404, 'Jadwal ujian tidak ditemukan atau sudah dihapus.');
                }
                ChangeLog::track($db, 'exams', ['id' => $examId]);
                ChangeLog::track($db, 'exam_participants', ['exam_id' => $examId]);
                ChangeLog::track($db, 'exam_scores', ['exam_id' => $examId]);
                Db::query($db, 'DELETE FROM exam_scores WHERE exam_id = ?', [$examId]);
                Db::query($db, 'DELETE FROM exams WHERE id = ?', [$examId]);
                Helpers::audit($db, $auth, 'remove_from_schedule', 'exam', $examId);
                return $found;
            });

            return ['status' => 200, 'json' => ['exam' => $result]];
        }];

        $routes[] = ['GET', '#^/api/education/fan-weights$#', static function (array $req) use ($pdo): array {
            Auth::requireRoles($req['auth'], ['superadmin', 'education']);
            $query = $req['query'];

            if (empty($query['academicYear'])) {
                $rows = Db::fetchAll(
                    $pdo,
                    'SELECT * FROM fan_weights ORDER BY academic_year DESC, (class_level IS NULL) ASC, class_level'
                );
                return ['status' => 200, 'json' => ['weights' => array_map([Helpers::class, 'normalizeWeight'], $rows)]];
            }

            $year = Helpers::assertAcademicYear($query['academicYear']);
            $level = !empty($query['classLevel'])
                ? Domain::cleanText((string) $query['classLevel'], 80, 'Tingkatan kelas')
                : null;
            $row = Db::fetchOne(
                $pdo,
                'SELECT * FROM fan_weights
                 WHERE academic_year = ? AND (class_level <=> ? OR (? IS NOT NULL AND class_level IS NULL))
                 ORDER BY (class_level IS NULL) ASC LIMIT 1',
                [$year, $level, $level]
            );
            $weights = $row !== null
                ? Helpers::normalizeWeight($row)
                : ['academic_year' => $year, 'class_level' => $level, 'core_percent' => 70, 'non_core_percent' => 30];
            return ['status' => 200, 'json' => ['weights' => $weights]];
        }];

        $routes[] = ['PUT', '#^/api/education/fan-weights$#', static function (array $req) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'education']);
            $body = $req['body'];

            $year = Helpers::assertAcademicYear($body['academicYear'] ?? null);
            $level = !empty($body['classLevel']) ? Domain::cleanText($body['classLevel'], 80, 'Tingkatan kelas') : null;
            $core = $body['corePercent'] ?? null;
            $nonCore = $body['nonCorePercent'] ?? null;

            if (!is_numeric($core) || !is_numeric($nonCore)) {
                throw new ApiError(400, 'Persentase fan pokok dan non-pokok harus berupa bilangan bulat dengan jumlah 100.');
            }
            $coreInt = (int) $core;
            $nonCoreInt = (int) $nonCore;
            if ((float) $core != $coreInt || (float) $nonCore != $nonCoreInt || $coreInt < 0 || $nonCoreInt < 0 || $coreInt + $nonCoreInt !== 100) {
                throw new ApiError(400, 'Persentase fan pokok dan non-pokok harus berupa bilangan bulat dengan jumlah 100.');
            }

            $weights = Db::transaction($pdo, static function (PDO $db) use ($auth, $year, $level, $coreInt, $nonCoreInt): array {
                $found = Db::fetchOne(
                    $db,
                    'SELECT * FROM fan_weights WHERE academic_year = ? AND class_level <=> ? FOR UPDATE',
                    [$year, $level]
                );
                ChangeLog::track($db, 'fan_weights', ['academic_year' => $year, 'class_level' => $level]);
                if ($found !== null) {
                    $id = $found['id'];
                    Db::query(
                        $db,
                        'UPDATE fan_weights SET core_percent = ?, non_core_percent = ?, updated_by = ?, updated_at = NOW(3) WHERE id = ?',
                        [$coreInt, $nonCoreInt, $auth['user']['id'], $id]
                    );
                } else {
                    $id = Uuid::v4();
                    Db::query(
                        $db,
                        'INSERT INTO fan_weights(id, academic_year, class_level, core_percent, non_core_percent, updated_by)
                         VALUES (?,?,?,?,?,?)',
                        [$id, $year, $level, $coreInt, $nonCoreInt, $auth['user']['id']]
                    );
                }
                $row = Db::fetchOne($db, 'SELECT * FROM fan_weights WHERE id = ?', [$id]);
                Helpers::audit($db, $auth, 'update', 'fan_weights', $id);
                return Helpers::normalizeWeight($row);
            });

            return ['status' => 200, 'json' => ['weights' => $weights]];
        }];

        $routes[] = ['GET', '#^/api/education/gradebook$#', static function (array $req) use ($pdo): array {
            Auth::requireRoles($req['auth'], ['superadmin', 'education']);
            $query = $req['query'];

            $year = Helpers::assertAcademicYear($query['academicYear'] ?? null);
            $semester = Helpers::assertSemester($query['semester'] ?? null);
            $level = (string) Domain::cleanText($query['classLevel'] ?? null, 80, 'Tingkatan kelas', false);
            $section = Domain::cleanText($query['classSection'] ?? '', 80, 'Rombongan kelas') ?? '';

            $examRows = Db::fetchAll(
                $pdo,
                "SELECT * FROM exams
                 WHERE academic_year = ? AND semester = ? AND class_level = ?
                   AND (class_section = ? OR class_section = '')
                 ORDER BY exam_date, name",
                [$year, $semester, $level, $section]
            );

            $latestRow = Db::fetchOne($pdo, 'SELECT MAX(academic_year) AS max_year FROM exams');
            $isLatestYear = ($latestRow !== null && $latestRow['max_year'] === $year) ? 1 : 0;

            $studentRows = Db::fetchAll(
                $pdo,
                "SELECT id, nis, name, gender, room, status, class_level, class_section
                 FROM students
                 WHERE archived_at IS NULL AND (id IN (
                      SELECT DISTINCT participant.student_id
                      FROM exam_participants participant
                      JOIN exams archived_exam ON archived_exam.id = participant.exam_id
                      WHERE archived_exam.academic_year = ? AND archived_exam.semester = ?
                        AND archived_exam.class_level = ?
                        AND (archived_exam.class_section = ? OR archived_exam.class_section = '')
                        AND participant.class_level_snapshot = ?
                        AND participant.class_section_snapshot = ?
                        AND NOT EXISTS (
                          SELECT 1 FROM student_promotions promotion
                          WHERE promotion.student_id = participant.student_id
                            AND promotion.academic_year = ? AND promotion.semester = ?
                            AND promotion.to_class = ? AND promotion.to_section = ?
                        )
                    )
                    OR (? = 1
                        AND status = 'santri' AND class_level = ? AND COALESCE(class_section, '') = ?
                        AND NOT EXISTS (
                          SELECT 1 FROM student_promotions promotion
                          WHERE promotion.student_id = students.id
                            AND promotion.academic_year = ? AND promotion.semester = ?
                            AND promotion.to_class = ? AND promotion.to_section = ?
                        ))
                    OR EXISTS (
                      SELECT 1 FROM student_promotions promotion
                      WHERE promotion.student_id = students.id
                        AND promotion.academic_year = ? AND promotion.semester = ?
                        AND promotion.from_class = ? AND promotion.from_section = ?
                    ))
                 ORDER BY LOWER(name), nis",
                [
                    $year, $semester, $level, $section, $level, $section, $year, $semester, $level, $section,
                    $isLatestYear, $level, $section, $year, $semester, $level, $section,
                    $year, $semester, $level, $section,
                ]
            );

            $weightRow = Db::fetchOne(
                $pdo,
                'SELECT * FROM fan_weights
                 WHERE academic_year = ? AND (class_level = ? OR class_level IS NULL)
                 ORDER BY (class_level IS NULL) ASC LIMIT 1',
                [$year, $level]
            );
            $weights = $weightRow !== null
                ? Helpers::normalizeWeight($weightRow)
                : ['core_percent' => 70, 'non_core_percent' => 30];

            $exams = array_map([Helpers::class, 'normalizeExam'], $examRows);
            $examIds = array_column($exams, 'id');
            $studentIds = array_column($studentRows, 'id');

            $scoreIndex = [];
            $participantSnapshots = [];

            if ($examIds !== [] && $studentIds !== []) {
                $scoreRows = Db::fetchAll(
                    $pdo,
                    'SELECT exam_id, student_id, score, student_nis_snapshot, student_name_snapshot
                     FROM exam_scores
                     WHERE exam_id IN (' . Db::placeholders(count($examIds)) . ')
                       AND student_id IN (' . Db::placeholders(count($studentIds)) . ')',
                    [...$examIds, ...$studentIds]
                );
                foreach ($scoreRows as $sc) {
                    $scoreIndex[$sc['student_id'] . ':' . $sc['exam_id']] = (float) $sc['score'];
                }
            }

            if ($examIds !== []) {
                $partRows = Db::fetchAll(
                    $pdo,
                    'SELECT student_id, student_nis_snapshot, student_name_snapshot
                     FROM exam_participants
                     WHERE exam_id IN (' . Db::placeholders(count($examIds)) . ')
                     ORDER BY student_id, created_at, exam_id',
                    $examIds
                );
                foreach ($partRows as $p) {
                    if (!isset($participantSnapshots[$p['student_id']])) {
                        $participantSnapshots[$p['student_id']] = [
                            'nis' => $p['student_nis_snapshot'],
                            'name' => $p['student_name_snapshot'],
                        ];
                    }
                }
            }

            $results = [];
            foreach ($studentRows as $st) {
                $snapshot = $participantSnapshots[$st['id']] ?? null;
                $scores = [];
                $complete = count($exams) > 0;
                $coreVals = [];
                $nonCoreVals = [];

                foreach ($exams as $exam) {
                    $key = $st['id'] . ':' . $exam['id'];
                    $val = $scoreIndex[$key] ?? null;
                    $scores[] = ['examId' => $exam['id'], 'score' => $val];
                    if ($val === null) {
                        $complete = false;
                    } elseif ($exam['category'] === 'pokok') {
                        $coreVals[] = $val;
                    } else {
                        $nonCoreVals[] = $val;
                    }
                }

                $coreAverage = $coreVals !== [] ? array_sum($coreVals) / count($coreVals) : null;
                $nonCoreAverage = $nonCoreVals !== [] ? array_sum($nonCoreVals) / count($nonCoreVals) : null;
                $hasRequiredGroups =
                    ((int) $weights['core_percent'] === 0 || $coreAverage !== null) &&
                    ((int) $weights['non_core_percent'] === 0 || $nonCoreAverage !== null);

                $finalScore = ($complete && $hasRequiredGroups)
                    ? round(
                        ($coreAverage ?? 0.0) * ((int) $weights['core_percent']) / 100.0 +
                        ($nonCoreAverage ?? 0.0) * ((int) $weights['non_core_percent']) / 100.0,
                        2
                    )
                    : null;

                $participant = $snapshot !== null
                    ? array_merge($st, ['nis' => $snapshot['nis'], 'name' => $snapshot['name']])
                    : $st;

                $results[] = [
                    'student' => $participant,
                    'scores' => $scores,
                    'coreAverage' => $coreAverage,
                    'nonCoreAverage' => $nonCoreAverage,
                    'finalScore' => $finalScore,
                    'rank' => null,
                ];
            }

            // Rank indices of non-null finalScore
            $rankedIndices = [];
            foreach ($results as $idx => $res) {
                if ($res['finalScore'] !== null) {
                    $rankedIndices[] = $idx;
                }
            }
            usort($rankedIndices, static function (int $a, int $b) use ($results): int {
                $cmp = $results[$b]['finalScore'] <=> $results[$a]['finalScore'];
                if ($cmp !== 0) {
                    return $cmp;
                }
                return strcmp((string) $results[$a]['student']['nis'], (string) $results[$b]['student']['nis']);
            });

            $priorScore = null;
            $rank = 0;
            foreach ($rankedIndices as $pos => $idx) {
                $fs = $results[$idx]['finalScore'];
                if ($fs !== $priorScore) {
                    $rank = $pos + 1;
                }
                $results[$idx]['rank'] = $rank;
                $priorScore = $fs;
            }

            return [
                'status' => 200,
                'json' => [
                    'academicYear' => $year,
                    'semester' => $semester,
                    'classLevel' => $level,
                    'classSection' => $section,
                    'weights' => $weights,
                    'exams' => $exams,
                    'results' => $results,
                ],
            ];
        }];

        $routes[] = ['PUT', '#^/api/education/exams/([^/]+)/scores/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'education']);
            [$examId, $studentId] = $params;
            $rawScore = $req['body']['score'] ?? null;
            if (!is_numeric($rawScore)) {
                throw new ApiError(400, 'Nilai harus berada pada rentang 0 sampai 100.');
            }
            $score = (float) $rawScore;
            if (!is_finite($score) || $score < 0 || $score > 100) {
                throw new ApiError(400, 'Nilai harus berada pada rentang 0 sampai 100.');
            }

            $saved = Db::transaction($pdo, static function (PDO $db) use ($auth, $examId, $studentId, $score): array {
                $exam = Db::fetchOne($db, 'SELECT * FROM exams WHERE id = ?', [$examId]);
                if ($exam === null) {
                    throw new ApiError(404, 'Ujian tidak ditemukan.');
                }
                $student = Db::fetchOne($db, 'SELECT status, nis, name, class_level, class_section FROM students WHERE id = ? AND archived_at IS NULL', [$studentId]);
                if ($student === null) {
                    throw new ApiError(404, 'Peserta ujian tidak ditemukan.');
                }
                $existingParticipant = Db::fetchOne(
                    $db,
                    'SELECT exam_id FROM exam_participants WHERE exam_id = ? AND student_id = ?',
                    [$examId, $studentId]
                );
                $stillInExamClass = $student['status'] === 'santri'
                    && $student['class_level'] === $exam['class_level']
                    && ($exam['class_section'] === '' || $student['class_section'] === $exam['class_section']);
                if (!$stillInExamClass && $existingParticipant === null) {
                    throw new ApiError(400, 'Santri tidak berada pada kelas ujian ini.');
                }
                $existing = Db::fetchOne(
                    $db,
                    'SELECT * FROM exam_scores WHERE exam_id = ? AND student_id = ? FOR UPDATE',
                    [$examId, $studentId]
                );

                ChangeLog::track($db, 'exam_participants', ['exam_id' => $examId, 'student_id' => $studentId]);
                ChangeLog::track($db, 'exam_scores', ['exam_id' => $examId, 'student_id' => $studentId]);
                Db::query(
                    $db,
                    'INSERT INTO exam_participants(
                       exam_id, student_id, student_nis_snapshot, student_name_snapshot,
                       class_level_snapshot, class_section_snapshot
                     ) VALUES (?,?,?,?,?,?)
                     ON DUPLICATE KEY UPDATE exam_id = exam_id',
                    [
                        $examId, $studentId, $student['nis'], $student['name'],
                        $exam['class_level'], !empty($exam['class_section']) ? $exam['class_section'] : ($student['class_section'] ?? ''),
                    ]
                );

                $scoreId = $existing['id'] ?? Uuid::v4();
                Db::query(
                    $db,
                    'INSERT INTO exam_scores(
                       id, exam_id, student_id, score, updated_by, student_nis_snapshot,
                       student_name_snapshot, class_level_snapshot, class_section_snapshot
                     ) VALUES (?,?,?,?,?,?,?,?,?)
                     ON DUPLICATE KEY UPDATE score = VALUES(score), updated_by = VALUES(updated_by), updated_at = NOW(3)',
                    [
                        $scoreId, $examId, $studentId, $score, $auth['user']['id'],
                        $student['nis'], $student['name'], $student['class_level'], $student['class_section'] ?? '',
                    ]
                );
                $row = Db::fetchOne($db, 'SELECT * FROM exam_scores WHERE exam_id = ? AND student_id = ?', [$examId, $studentId]);
                Helpers::audit($db, $auth, 'update', 'exam_score', $row['id']);
                $row['score'] = (float) $row['score'];
                return Helpers::normalizeTimestampFields($row, ['updated_at']);
            });

            return ['status' => 200, 'json' => ['score' => $saved]];
        }];

        $routes[] = ['DELETE', '#^/api/education/exams/([^/]+)/scores/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'education']);
            [$examId, $studentId] = $params;

            Db::transaction($pdo, static function (PDO $db) use ($auth, $examId, $studentId): void {
                $existing = Db::fetchOne(
                    $db,
                    'SELECT * FROM exam_scores WHERE exam_id = ? AND student_id = ? FOR UPDATE',
                    [$examId, $studentId]
                );
                if ($existing !== null) {
                    ChangeLog::track($db, 'exam_scores', ['id' => $existing['id']]);
                    Db::query($db, 'DELETE FROM exam_scores WHERE id = ?', [$existing['id']]);
                    Helpers::audit($db, $auth, 'delete', 'exam_score', $existing['id']);
                }
            });

            return ['status' => 204];
        }];

        $routes[] = ['GET', '#^/api/education/comments$#', static function (array $req) use ($pdo): array {
            Auth::requireRoles($req['auth'], ['superadmin', 'education']);
            $studentId = !empty($req['query']['studentId'])
                ? Domain::cleanText((string) $req['query']['studentId'], 36, 'ID santri', false)
                : null;

            if ($studentId !== null) {
                $rows = Db::fetchAll(
                    $pdo,
                    "SELECT c.*, COALESCE(u.display_name, 'Akun dihapus') AS author_name
                     FROM teacher_comments c LEFT JOIN app_users u ON u.id = c.author_id
                     WHERE c.student_id = ?
                     ORDER BY c.comment_date DESC, c.created_at DESC
                     LIMIT 1000",
                    [$studentId]
                );
            } else {
                $rows = Db::fetchAll(
                    $pdo,
                    "SELECT c.*, COALESCE(u.display_name, 'Akun dihapus') AS author_name
                     FROM teacher_comments c LEFT JOIN app_users u ON u.id = c.author_id
                     ORDER BY c.comment_date DESC, c.created_at DESC
                     LIMIT 1000"
                );
            }
            $rows = array_map(static fn (array $r): array => Helpers::normalizeTimestampFields($r, ['created_at']), $rows);
            return ['status' => 200, 'json' => ['comments' => $rows]];
        }];

        $routes[] = ['POST', '#^/api/education/comments$#', static function (array $req) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin', 'education']);
            $body = $req['body'];

            $studentId = (string) Domain::cleanText($body['studentId'] ?? null, 36, 'ID santri', false);
            $comment = (string) Domain::cleanText($body['body'] ?? null, 2000, 'Komentar', false);
            $commentDate = !empty($body['commentDate'])
                ? (string) Domain::validateIsoDate($body['commentDate'], 'Tanggal komentar')
                : gmdate('Y-m-d');
            $id = Uuid::v4();

            $created = Db::transaction($pdo, static function (PDO $db) use ($auth, $id, $studentId, $commentDate, $comment): array {
                $student = Db::fetchOne($db, 'SELECT status FROM students WHERE id = ? AND archived_at IS NULL', [$studentId]);
                if ($student === null || $student['status'] !== 'santri') {
                    throw new ApiError(404, 'Santri aktif tidak ditemukan.');
                }
                ChangeLog::track($db, 'teacher_comments', ['id' => $id]);
                Db::query(
                    $db,
                    'INSERT INTO teacher_comments(id, student_id, author_id, comment_date, body)
                     VALUES (?,?,?,?,?)',
                    [$id, $studentId, $auth['user']['id'], $commentDate, $comment]
                );
                Helpers::audit($db, $auth, 'create', 'teacher_comment', $id);
                $row = Db::fetchOne($db, 'SELECT * FROM teacher_comments WHERE id = ?', [$id]);
                return Helpers::normalizeTimestampFields($row, ['created_at']);
            });

            return ['status' => 201, 'json' => ['comment' => $created]];
        }];
    }
}
