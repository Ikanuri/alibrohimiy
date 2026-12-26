<?php

declare(strict_types=1);

namespace App\Routes;

use App\ApiError;
use App\Auth;
use App\ChangeLog;
use App\Db;
use App\Domain;
use App\Helpers;
use App\Uploads;
use App\Uuid;
use PDO;

/** Foto santri, template kartu santri, dan template surat. */
final class DocumentRoutes
{
    private const ROLES = ['superadmin', 'secretary'];

    private static function number(array $source, string $key, float $min, float $max, float $default): float
    {
        $value = $source[$key] ?? $default;
        if ((!is_int($value) && !is_float($value)) || $value < $min || $value > $max) {
            throw new ApiError(400, "Tata letak kartu tidak valid ({$key}).");
        }
        return round((float) $value, 2);
    }

    /** Posisi dalam persen dari ukuran kartu, ukuran benda dalam mm, huruf dalam pt. */
    private static function cardLayout(mixed $input): array
    {
        $input = is_array($input) ? $input : [];
        $field = static fn (string $key): array => is_array($input[$key] ?? null) ? $input[$key] : [];
        $place = static fn (array $f, float $x, float $y): array => [
            'visible' => ($f['visible'] ?? true) === true,
            'x' => self::number($f, 'x', 0, 100, $x),
            'y' => self::number($f, 'y', 0, 100, $y),
        ];
        $text = static fn (array $f, float $x, float $y, float $pt, bool $bold): array => $place($f, $x, $y) + [
            'fontPt' => self::number($f, 'fontPt', 4, 40, $pt),
            'bold' => ($f['bold'] ?? $bold) === true,
            'color' => preg_match('/^#[0-9a-fA-F]{6}$/', (string) ($f['color'] ?? '')) ? $f['color'] : '#000000',
        ];
        // Label di depan isian, misalnya "Ayah:". Boleh dikosongkan.
        $labeled = static fn (array $f, float $y, string $label): array => $text($f, 5, $y, 8, false) + [
            'label' => mb_substr(trim(is_string($f['label'] ?? null) ? $f['label'] : $label), 0, 20),
        ];
        return [
            'widthMm' => self::number($input, 'widthMm', 30, 200, 85.6),
            'heightMm' => self::number($input, 'heightMm', 30, 200, 54),
            'name' => $text($field('name'), 5, 28, 11, true),
            'nis' => $text($field('nis'), 5, 39, 9, false),
            'birth' => $labeled($field('birth'), 50, 'Tetala:'),
            'father' => $labeled($field('father'), 60, 'Ayah:'),
            'mother' => $labeled($field('mother'), 70, 'Ibu:'),
            'address' => $labeled($field('address'), 78, 'Alamat:') + [
                'widthPct' => self::number($field('address'), 'widthPct', 10, 100, 66),
            ],
            'qr' => $place($field('qr'), 75, 75) + ['sizeMm' => self::number($field('qr'), 'sizeMm', 8, 60, 12)],
            'photo' => $place($field('photo'), 72, 22) + [
                'widthMm' => self::number($field('photo'), 'widthMm', 8, 80, 21),
                'heightMm' => self::number($field('photo'), 'heightMm', 8, 80, 28),
            ],
        ];
    }

    private static function signatures(mixed $input): array
    {
        $rows = [];
        foreach (is_array($input) ? array_slice($input, 0, 8) : [] as $row) {
            $row = is_array($row) ? $row : [];
            $role = Domain::cleanText($row['role'] ?? null, 120, 'Jabatan penanda tangan');
            $name = Domain::cleanText($row['name'] ?? null, 120, 'Nama penanda tangan');
            if ($role !== null || $name !== null) {
                $rows[] = ['role' => $role ?? '', 'name' => $name ?? ''];
            }
        }
        return $rows;
    }

    private static function normalize(array $row): array
    {
        foreach (['background_file' => 'background', 'letterhead_file' => 'letterhead'] as $column => $name) {
            if (array_key_exists($column, $row)) {
                $row["{$name}_version"] = $row[$column] === null ? null : substr(sha1($row[$column]), 0, 10);
                unset($row[$column]);
            }
        }
        foreach (['layout', 'signatures'] as $json) {
            if (isset($row[$json])) {
                $row[$json] = json_decode($row[$json], true);
            }
        }
        unset($row['created_by'], $row['created_at']);
        return $row;
    }

    /** Nilai kolom untuk template, dari isi permintaan. */
    private static function values(string $table, array $body): array
    {
        $values = ['name' => (string) Domain::cleanText($body['name'] ?? null, 120, 'Nama template', false)];
        if ($table === 'card_templates') {
            return $values + ['layout' => json_encode(self::cardLayout($body['layout'] ?? null), JSON_THROW_ON_ERROR)];
        }
        return $values + [
            'paper' => Helpers::assertEnum($body['paper'] ?? 'A4', ['A4', 'folio'], 'Ukuran kertas'),
            'body' => (string) Domain::cleanText($body['body'] ?? null, 15000, 'Isi surat', false),
            'signatures' => json_encode(self::signatures($body['signatures'] ?? null), JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
        ];
    }

    private static function findTemplate(PDO $db, string $table, string $id): array
    {
        $row = Db::fetchOne($db, "SELECT * FROM {$table} WHERE id = ?", [$id]);
        if ($row === null) {
            throw new ApiError(404, 'Template tidak ditemukan.');
        }
        return $row;
    }

    private static function registerTemplates(array &$routes, PDO $pdo, string $path, string $table, string $entity, string $fileColumn): void
    {
        $assertNameFree = static function (PDO $db, string $name, string $id) use ($table): void {
            if (Db::fetchOne($db, "SELECT id FROM {$table} WHERE name = ? AND id <> ?", [$name, $id]) !== null) {
                throw new ApiError(409, 'Nama template ini sudah dipakai.');
            }
        };

        $routes[] = ['GET', "#^{$path}$#", static function (array $req) use ($pdo, $table): array {
            Auth::requireRoles($req['auth'], self::ROLES);
            $rows = Db::fetchAll($pdo, "SELECT * FROM {$table} ORDER BY name");
            return ['status' => 200, 'json' => ['templates' => array_map(self::normalize(...), $rows)]];
        }];

        $routes[] = ['POST', "#^{$path}$#", static function (array $req) use ($pdo, $table, $entity, $assertNameFree): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, self::ROLES);
            $values = self::values($table, $req['body']);
            $id = Uuid::v4();
            $row = Db::transaction($pdo, static function (PDO $db) use ($auth, $table, $entity, $values, $id, $assertNameFree): array {
                $assertNameFree($db, $values['name'], $id);
                ChangeLog::track($db, $table, ['id' => $id]);
                Db::query(
                    $db,
                    "INSERT INTO {$table}(id, " . implode(', ', array_keys($values)) . ', created_by) VALUES (?, '
                        . Db::placeholders(count($values)) . ', ?)',
                    [$id, ...array_values($values), $auth['user']['id']]
                );
                Helpers::audit($db, $auth, 'create', $entity, $id, ['name' => $values['name']]);
                return self::findTemplate($db, $table, $id);
            });
            return ['status' => 201, 'json' => ['template' => self::normalize($row)]];
        }];

        $routes[] = ['PUT', "#^{$path}/([^/]+)$#", static function (array $req, array $params) use ($pdo, $table, $entity, $assertNameFree): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, self::ROLES);
            $values = self::values($table, $req['body']);
            $row = Db::transaction($pdo, static function (PDO $db) use ($auth, $table, $entity, $values, $params, $assertNameFree): array {
                self::findTemplate($db, $table, $params[0]);
                $assertNameFree($db, $values['name'], $params[0]);
                ChangeLog::track($db, $table, ['id' => $params[0]]);
                $sets = implode(', ', array_map(static fn (string $c): string => "{$c} = ?", array_keys($values)));
                Db::query($db, "UPDATE {$table} SET {$sets} WHERE id = ?", [...array_values($values), $params[0]]);
                Helpers::audit($db, $auth, 'update', $entity, $params[0], ['name' => $values['name']]);
                return self::findTemplate($db, $table, $params[0]);
            });
            return ['status' => 200, 'json' => ['template' => self::normalize($row)]];
        }];

        $routes[] = ['DELETE', "#^{$path}/([^/]+)$#", static function (array $req, array $params) use ($pdo, $table, $entity): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, self::ROLES);
            Db::transaction($pdo, static function (PDO $db) use ($auth, $table, $entity, $params): void {
                $row = self::findTemplate($db, $table, $params[0]);
                ChangeLog::track($db, $table, ['id' => $params[0]]);
                Db::query($db, "DELETE FROM {$table} WHERE id = ?", [$params[0]]);
                Helpers::audit($db, $auth, 'delete', $entity, $params[0], ['name' => $row['name']]);
            });
            return ['status' => 204];
        }];

        $routes[] = ['GET', "#^{$path}/([^/]+)/image$#", static function (array $req, array $params) use ($pdo, $table, $fileColumn): array {
            Auth::requireRoles($req['auth'], self::ROLES);
            return Uploads::response(self::findTemplate($pdo, $table, $params[0])[$fileColumn]);
        }];

        $saveImage = static function (array $auth, string $id, ?string $file) use ($pdo, $table, $entity, $fileColumn): array {
            $row = Db::transaction($pdo, static function (PDO $db) use ($auth, $id, $file, $table, $entity, $fileColumn): array {
                ChangeLog::track($db, $table, ['id' => $id]);
                Db::query($db, "UPDATE {$table} SET {$fileColumn} = ? WHERE id = ?", [$file, $id]);
                Helpers::audit($db, $auth, 'update_image', $entity, $id);
                return self::findTemplate($db, $table, $id);
            });
            return ['status' => 200, 'json' => ['template' => self::normalize($row)]];
        };
        $routes[] = ['POST', "#^{$path}/([^/]+)/image$#", static function (array $req, array $params) use ($pdo, $table, $entity, $saveImage): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, self::ROLES);
            self::findTemplate($pdo, $table, $params[0]);
            return $saveImage($auth, $params[0], Uploads::storeImage($table === 'card_templates' ? 'card' : 'letter', 5 * 1048576));
        }];
        $routes[] = ['DELETE', "#^{$path}/([^/]+)/image$#", static function (array $req, array $params) use ($pdo, $table, $saveImage): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, self::ROLES);
            self::findTemplate($pdo, $table, $params[0]);
            return $saveImage($auth, $params[0], null);
        }];
    }

    public static function register(array &$routes, PDO $pdo): void
    {
        self::registerTemplates($routes, $pdo, '/api/card-templates', 'card_templates', 'card_template', 'background_file');
        self::registerTemplates($routes, $pdo, '/api/letter-templates', 'letter_templates', 'letter_template', 'letterhead_file');

        $findStudent = static function (string $id) use ($pdo): array {
            $row = Db::fetchOne($pdo, 'SELECT id, photo_file FROM students WHERE id = ? AND archived_at IS NULL', [$id]);
            if ($row === null) {
                throw new ApiError(404, 'Data santri tidak ditemukan.');
            }
            return $row;
        };
        $savePhoto = static function (array $auth, string $id, ?string $file) use ($pdo): array {
            $row = Db::transaction($pdo, static function (PDO $db) use ($auth, $id, $file): array {
                ChangeLog::track($db, 'students', ['id' => $id]);
                Db::query(
                    $db,
                    'UPDATE students SET photo_file = ?, updated_by = ?, updated_at = NOW(3) WHERE id = ?',
                    [$file, $auth['user']['id'], $id]
                );
                Helpers::audit($db, $auth, 'update_photo', 'student', $id);
                return Db::fetchOne($db, 'SELECT * FROM students WHERE id = ?', [$id]);
            });
            return ['status' => 200, 'json' => ['student' => Helpers::normalizeStudent($row)]];
        };

        $routes[] = ['GET', '#^/api/students/([^/]+)/photo$#', static function (array $req, array $params) use ($findStudent): array {
            Auth::requireRoles($req['auth'], self::ROLES);
            return Uploads::response($findStudent($params[0])['photo_file']);
        }];
        $routes[] = ['POST', '#^/api/students/([^/]+)/photo$#', static function (array $req, array $params) use ($findStudent, $savePhoto): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, self::ROLES);
            $findStudent($params[0]);
            return $savePhoto($auth, $params[0], Uploads::storeImage('photo', 1048576));
        }];
        $routes[] = ['DELETE', '#^/api/students/([^/]+)/photo$#', static function (array $req, array $params) use ($findStudent, $savePhoto): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, self::ROLES);
            $findStudent($params[0]);
            return $savePhoto($auth, $params[0], null);
        }];
    }
}
