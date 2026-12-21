<?php

declare(strict_types=1);

namespace App\Routes;

use App\ApiError;
use App\Auth;
use App\Db;
use App\Domain;
use App\Helpers;
use App\Uuid;
use PDO;

final class AdminRoutes
{
    public static function register(array &$routes, PDO $pdo): void
    {
        $routes[] = ['GET', '#^/api/admin/users$#', static function (array $req) use ($pdo): array {
            Auth::requireRoles($req['auth'], ['superadmin']);
            $rows = Db::fetchAll(
                $pdo,
                'SELECT id, email, display_name, role, is_active, created_at, updated_at
                 FROM app_users ORDER BY display_name, email'
            );
            return [
                'status' => 200,
                'json' => ['users' => array_map([Helpers::class, 'normalizeUser'], $rows)],
            ];
        }];

        $routes[] = ['POST', '#^/api/admin/users$#', static function (array $req) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin']);
            $body = $req['body'];

            $email = Helpers::validateEmail($body['email'] ?? null);
            $displayName = (string) Domain::cleanText($body['displayName'] ?? null, 120, 'Nama admin', false);
            $role = Helpers::assertEnum($body['role'] ?? null, Domain::ROLES, 'Peran admin');
            $password = Helpers::validatePassword($body['password'] ?? null);
            $passwordHash = password_hash($password, PASSWORD_BCRYPT, ['cost' => 12]);
            $id = Uuid::v4();

            $user = Db::transaction($pdo, static function (PDO $db) use ($auth, $id, $email, $displayName, $passwordHash, $role): array {
                Db::query(
                    $db,
                    'INSERT INTO app_users(id, email, display_name, password_hash, role)
                     VALUES (?, ?, ?, ?, ?)',
                    [$id, $email, $displayName, $passwordHash, $role]
                );
                $created = Db::fetchOne(
                    $db,
                    'SELECT id, email, display_name, role, is_active, created_at FROM app_users WHERE id = ?',
                    [$id]
                );
                Helpers::audit($db, $auth, 'create', 'app_user', $id, ['role' => $role]);
                return Helpers::normalizeUser($created);
            });

            return ['status' => 201, 'json' => ['user' => $user]];
        }];

        $routes[] = ['POST', '#^/api/admin/users/([^/]+)/reset-password$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin']);
            $id = $params[0];
            $password = Helpers::validatePassword($req['body']['password'] ?? null, 'Kata sandi baru');
            $passwordHash = password_hash($password, PASSWORD_BCRYPT, ['cost' => 12]);

            Db::transaction($pdo, static function (PDO $db) use ($auth, $id, $passwordHash): void {
                $found = Db::fetchOne($db, 'SELECT id FROM app_users WHERE id = ? FOR UPDATE', [$id]);
                if ($found === null) {
                    throw new ApiError(404, 'Admin tidak ditemukan.');
                }
                Db::query(
                    $db,
                    'UPDATE app_users SET password_hash = ?, password_changed_at = NOW(3), updated_at = NOW(3) WHERE id = ?',
                    [$passwordHash, $id]
                );
                Db::query($db, 'DELETE FROM user_sessions WHERE user_id = ?', [$id]);
                Helpers::audit($db, $auth, 'reset_password', 'app_user', $id);
            });

            return ['status' => 204];
        }];

        $routes[] = ['DELETE', '#^/api/admin/users/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin']);
            $id = $params[0];

            Db::transaction($pdo, static function (PDO $db) use ($auth, $id): void {
                Db::withAdvisoryLock($db, 'alibrohimiy:superadmin-roster', static function () use ($db, $auth, $id): void {
                    $target = Db::fetchOne(
                        $db,
                        'SELECT id, email, display_name, role, is_active FROM app_users WHERE id = ? FOR UPDATE',
                        [$id]
                    );
                    if ($target === null) {
                        throw new ApiError(404, 'Admin tidak ditemukan.');
                    }
                    if ($id === $auth['user']['id']) {
                        throw new ApiError(400, 'Akun yang sedang digunakan tidak dapat dihapus.');
                    }
                    if ($target['role'] === 'superadmin' && (int) $target['is_active'] === 1) {
                        $countRow = Db::fetchOne(
                            $db,
                            "SELECT COUNT(*) AS count FROM app_users WHERE role = 'superadmin' AND is_active = 1"
                        );
                        if ((int) ($countRow['count'] ?? 0) <= 1) {
                            throw new ApiError(400, 'Setidaknya satu super admin aktif harus dipertahankan.');
                        }
                    }
                    Helpers::audit($db, $auth, 'delete', 'app_user', $id, [
                        'email' => $target['email'],
                        'displayName' => $target['display_name'],
                        'role' => $target['role'],
                    ]);
                    Db::query($db, 'DELETE FROM app_users WHERE id = ?', [$id]);
                });
            });

            return ['status' => 204];
        }];

        $routes[] = ['PATCH', '#^/api/admin/users/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin']);
            $id = $params[0];
            $body = $req['body'];

            $user = Db::transaction($pdo, static function (PDO $db) use ($auth, $id, $body): array {
                return Db::withAdvisoryLock($db, 'alibrohimiy:superadmin-roster', static function () use ($db, $auth, $id, $body): array {
                    $existing = Db::fetchOne($db, 'SELECT * FROM app_users WHERE id = ? FOR UPDATE', [$id]);
                    if ($existing === null) {
                        throw new ApiError(404, 'Admin tidak ditemukan.');
                    }

                    $displayName = array_key_exists('displayName', $body)
                        ? (string) Domain::cleanText($body['displayName'], 120, 'Nama admin', false)
                        : $existing['display_name'];
                    $role = array_key_exists('role', $body)
                        ? Helpers::assertEnum($body['role'], Domain::ROLES, 'Peran admin')
                        : $existing['role'];
                    $isActive = array_key_exists('isActive', $body)
                        ? $body['isActive']
                        : ((int) $existing['is_active'] === 1);

                    if (!is_bool($isActive)) {
                        throw new ApiError(400, 'Status aktif harus berupa boolean.');
                    }
                    if ($id === $auth['user']['id'] && (!$isActive || $role !== 'superadmin')) {
                        throw new ApiError(400, 'Akun yang sedang digunakan tidak dapat dinonaktifkan atau diturunkan perannya.');
                    }
                    if ($existing['role'] === 'superadmin' && (int) $existing['is_active'] === 1 && (!$isActive || $role !== 'superadmin')) {
                        $countRow = Db::fetchOne(
                            $db,
                            "SELECT COUNT(*) AS count FROM app_users WHERE role = 'superadmin' AND is_active = 1"
                        );
                        if ((int) ($countRow['count'] ?? 0) <= 1) {
                            throw new ApiError(400, 'Setidaknya satu super admin aktif harus dipertahankan.');
                        }
                    }

                    Db::query(
                        $db,
                        'UPDATE app_users SET display_name = ?, role = ?, is_active = ?, updated_at = NOW(3) WHERE id = ?',
                        [$displayName, $role, $isActive ? 1 : 0, $id]
                    );
                    if (!$isActive) {
                        Db::query($db, 'DELETE FROM user_sessions WHERE user_id = ?', [$id]);
                    }
                    Helpers::audit($db, $auth, 'update', 'app_user', $id, ['role' => $role, 'isActive' => $isActive]);
                    $updated = Db::fetchOne(
                        $db,
                        'SELECT id, email, display_name, role, is_active, created_at, updated_at FROM app_users WHERE id = ?',
                        [$id]
                    );
                    return Helpers::normalizeUser($updated);
                });
            });

            return ['status' => 200, 'json' => ['user' => $user]];
        }];

        $routes[] = ['GET', '#^/api/admin/audit$#', static function (array $req) use ($pdo): array {
            Auth::requireRoles($req['auth'], ['superadmin']);
            $query = $req['query'];
            $limit = min(200, max(1, (int) ($query['limit'] ?? 50)));
            $before = isset($query['before']) && $query['before'] !== ''
                ? Domain::cleanText((string) $query['before'], 40, 'ID audit')
                : null;

            if ($before !== null) {
                $rows = Db::fetchAll(
                    $pdo,
                    'SELECT a.*, u.display_name AS actor_name, u.email AS actor_email
                     FROM audit_log a LEFT JOIN app_users u ON u.id = a.actor_id
                     WHERE a.id < ?
                     ORDER BY a.id DESC LIMIT ?',
                    [(int) $before, $limit]
                );
            } else {
                $rows = Db::fetchAll(
                    $pdo,
                    'SELECT a.*, u.display_name AS actor_name, u.email AS actor_email
                     FROM audit_log a LEFT JOIN app_users u ON u.id = a.actor_id
                     ORDER BY a.id DESC LIMIT ?',
                    [$limit]
                );
            }

            return [
                'status' => 200,
                'json' => ['events' => array_map([Helpers::class, 'normalizeAuditEvent'], $rows)],
            ];
        }];

        $routes[] = ['POST', '#^/api/admin/audit/(\\d+)/revert$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, ['superadmin']);
            $eventId = (int) $params[0];

            Db::transaction($pdo, static function (PDO $db) use ($auth, $eventId): void {
                $event = Db::fetchOne($db, 'SELECT * FROM audit_log WHERE id = ? FOR UPDATE', [$eventId]);
                if ($event === null) {
                    throw new ApiError(404, 'Catatan audit tidak ditemukan.');
                }
                $metadata = json_decode((string) $event['metadata'], true);
                if ($event['action'] !== 'update' || !is_array($metadata) || ($metadata['reversible'] ?? false) !== true
                    || !array_key_exists('before', $metadata) || !array_key_exists('after', $metadata)) {
                    throw new ApiError(400, 'Perubahan ini tidak memiliki data yang cukup untuk dibatalkan.');
                }
                $alreadyReverted = Db::fetchOne(
                    $db,
                    "SELECT id FROM audit_log WHERE action = 'revert' AND JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.revertsEventId')) = ? LIMIT 1",
                    [(string) $eventId]
                );
                if ($alreadyReverted !== null) {
                    throw new ApiError(409, 'Perubahan audit ini sudah pernah dibatalkan.');
                }
                $laterChange = Db::fetchOne(
                    $db,
                    "SELECT id FROM audit_log
                     WHERE id > ? AND entity_type = ? AND entity_id <=> ? AND action IN ('update', 'revert', 'delete')
                     LIMIT 1",
                    [$eventId, $event['entity_type'], $event['entity_id']]
                );
                if ($laterChange !== null) {
                    throw new ApiError(409, 'Ada perubahan lebih baru pada data ini. Batalkan hanya perubahan terbaru secara berurutan.');
                }

                $entityConfig = [
                    'exam' => ['table' => 'exams', 'columns' => ['name', 'exam_type', 'category', 'exam_date', 'subject_name']],
                    'fee_type' => ['table' => 'fee_types', 'columns' => ['name', 'amount', 'due_date', 'note', 'sibling_discount_percent', 'sibling_discount_eligible', 'is_active']],
                    'exam_score' => ['table' => 'exam_scores', 'columns' => ['score', 'updated_by', 'student_nis_snapshot', 'student_name_snapshot', 'class_level_snapshot', 'class_section_snapshot']],
                    'fan_weights' => ['table' => 'fan_weights', 'columns' => ['academic_year', 'class_level', 'core_percent', 'non_core_percent', 'updated_by']],
                ];
                $entity = (string) $event['entity_type'];
                if (!isset($entityConfig[$entity])) {
                    throw new ApiError(400, 'Jenis perubahan ini belum didukung untuk pembatalan.');
                }
                $table = $entityConfig[$entity]['table'];
                $columns = $entityConfig[$entity]['columns'];
                $before = $metadata['before'];
                $after = $metadata['after'];
                if (($before !== null && !is_array($before)) || !is_array($after)
                    || array_diff(array_keys($after), $columns) !== []
                    || ($before !== null && array_diff(array_keys($before), $columns) !== [])) {
                    throw new ApiError(400, 'Data pembatalan audit tidak valid.');
                }

                $current = Db::fetchOne($db, "SELECT * FROM {$table} WHERE id = ? FOR UPDATE", [$event['entity_id']]);
                if ($current === null || count(array_intersect(array_keys($after), $columns)) !== count($columns)) {
                    throw new ApiError(409, 'Data yang pernah diubah sudah tidak tersedia atau format audit tidak lengkap.');
                }
                foreach ($columns as $column) {
                    if (!array_key_exists($column, $after) || $current[$column] !== $after[$column]) {
                        throw new ApiError(409, 'Data sudah berubah setelah catatan ini dibuat. Muat ulang audit sebelum mencoba lagi.');
                    }
                }

                if ($before === null) {
                    Db::query($db, "DELETE FROM {$table} WHERE id = ?", [$event['entity_id']]);
                } else {
                    foreach ($columns as $column) {
                        if (!array_key_exists($column, $before)) {
                            throw new ApiError(400, 'Data awal pembatalan audit tidak lengkap.');
                        }
                    }
                    $restoreColumns = match ($entity) {
                        'exam_score' => ['score', 'updated_by', 'student_nis_snapshot', 'student_name_snapshot', 'class_level_snapshot', 'class_section_snapshot'],
                        'exam' => ['exam_type', 'category', 'exam_date', 'subject_name'],
                        default => $columns,
                    };
                    $assignments = implode(', ', array_map(static fn (string $column): string => "{$column} = ?", $restoreColumns));
                    if ($entity === 'exam') {
                        $assignments .= ', name = ?';
                        $values = array_map(static fn (string $column): mixed => $before[$column], $restoreColumns);
                        $values[] = $before['name'];
                    } else {
                        $values = array_map(static fn (string $column): mixed => $before[$column], $restoreColumns);
                    }
                    if (in_array('updated_at', $columns, true)) {
                        $assignments .= ', updated_at = NOW(3)';
                    }
                    Db::query($db, "UPDATE {$table} SET {$assignments} WHERE id = ?", [...$values, $event['entity_id']]);
                }

                Helpers::audit($db, $auth, 'revert', $entity, $event['entity_id'], [
                    'revertsEventId' => $eventId,
                    'revertsAction' => $event['action'],
                ]);
            });

            return ['status' => 200, 'json' => ['message' => 'Perubahan audit berhasil dibatalkan.']];
        }];
    }
}
