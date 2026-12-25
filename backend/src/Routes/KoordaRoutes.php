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
use App\XlsxHelper;
use PDO;

final class KoordaRoutes
{
    private const ROLES = ['superadmin', 'alumni'];

    /**
     * Koorda dihitung saat ditampilkan: pindahan manual lebih dulu, lalu wilayah yang paling rinci
     * (desa, kecamatan, kabupaten). Alamat asal dipakai bila alamat sekarang kosong.
     *
     * @param array<string, string> $regionMap region_key => koorda_id
     * @return array{koordaId: ?string, source: string, isEstimate: bool, address: array{0: ?string, 1: ?string, 2: ?string}}
     */
    public static function resolve(array $student, array $regionMap, ?string $manualKoordaId): array
    {
        $isEstimate = trim((string) $student['current_regency']) === '';
        $prefix = $isEstimate ? '' : 'current_';
        $address = [$student["{$prefix}regency"], $student["{$prefix}district"], $student["{$prefix}village"]];
        $result = ['koordaId' => $manualKoordaId, 'source' => 'manual', 'isEstimate' => $isEstimate, 'address' => $address];
        if ($manualKoordaId !== null) {
            return $result;
        }
        for ($depth = 3; $depth >= 1; $depth--) {
            $key = Domain::regionKey(...array_slice($address, 0, $depth));
            if ($key !== '' && isset($regionMap[$key])) {
                return ['koordaId' => $regionMap[$key], 'source' => 'region'] + $result;
            }
        }
        return ['koordaId' => null, 'source' => 'none'] + $result;
    }

    /** @return array{koorda: list<array>, regions: list<array>, alumni: list<array>} */
    private static function load(PDO $pdo): array
    {
        $koorda = Db::fetchAll($pdo, 'SELECT id, name FROM koorda ORDER BY name');
        $regions = Db::fetchAll($pdo, 'SELECT * FROM koorda_regions ORDER BY region_key');
        $regionMap = array_column($regions, 'koorda_id', 'region_key');
        $manual = array_column(Db::fetchAll($pdo, 'SELECT student_id, koorda_id FROM koorda_members'), 'koorda_id', 'student_id');
        $alumni = Db::fetchAll(
            $pdo,
            "SELECT id, nis, name, gender, is_deceased, alumni_contact, parent_contact, hamlet, village, district, regency, province,
               current_address, current_village, current_district, current_regency, current_province
             FROM students WHERE status = 'alumni' AND archived_at IS NULL ORDER BY name, nis"
        );
        foreach ($alumni as &$student) {
            $student['koorda'] = self::resolve($student, $regionMap, $manual[$student['id']] ?? null);
        }
        return ['koorda' => $koorda, 'regions' => $regions, 'alumni' => $alumni];
    }

    private static function assertExists(PDO $db, mixed $koordaId): ?string
    {
        if ($koordaId === null || $koordaId === '') {
            return null;
        }
        $row = is_string($koordaId) ? Db::fetchOne($db, 'SELECT id FROM koorda WHERE id = ? FOR UPDATE', [$koordaId]) : null;
        if ($row === null) {
            throw new ApiError(404, 'Koorda tidak ditemukan.');
        }
        return $row['id'];
    }

    private static function assertNameFree(PDO $db, string $name, string $exceptId): void
    {
        if (Db::fetchOne($db, 'SELECT id FROM koorda WHERE name = ? AND id <> ?', [$name, $exceptId]) !== null) {
            throw new ApiError(409, 'Nama koorda ini sudah dipakai.');
        }
    }

    public static function register(array &$routes, PDO $pdo): void
    {
        $routes[] = ['GET', '#^/api/koorda$#', static function (array $req) use ($pdo): array {
            Auth::requireRoles($req['auth'], self::ROLES);
            $data = self::load($pdo);
            $regionRows = [];
            foreach ($data['regions'] as $region) {
                $regionRows[$region['region_key']] = [
                    'key' => $region['region_key'], 'regency' => $region['regency'], 'district' => $region['district'],
                    'village' => $region['village'], 'koordaId' => $region['koorda_id'], 'count' => 0,
                ];
            }
            $assignments = [];
            foreach ($data['alumni'] as $student) {
                $koorda = $student['koorda'];
                $assignments[$student['id']] = [
                    'koordaId' => $koorda['koordaId'], 'source' => $koorda['source'], 'isEstimate' => $koorda['isEstimate'],
                ];
                $previous = '';
                for ($depth = 1; $depth <= 3; $depth++) {
                    $key = Domain::regionKey(...array_slice($koorda['address'], 0, $depth));
                    if ($key === '' || $key === $previous) {
                        break;
                    }
                    $previous = $key;
                    $regionRows[$key] ??= [
                        'key' => $key, 'regency' => $koorda['address'][0], 'district' => $depth > 1 ? $koorda['address'][1] : null,
                        'village' => $depth > 2 ? $koorda['address'][2] : null, 'koordaId' => null, 'count' => 0,
                    ];
                    $regionRows[$key]['count']++;
                }
            }
            ksort($regionRows, SORT_STRING);
            return ['status' => 200, 'json' => [
                'koorda' => $data['koorda'],
                'regions' => array_values($regionRows),
                'assignments' => $assignments === [] ? (object) [] : $assignments,
            ]];
        }];

        $routes[] = ['POST', '#^/api/koorda$#', static function (array $req) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, self::ROLES);
            $name = (string) Domain::cleanText($req['body']['name'] ?? null, 120, 'Nama koorda', false);
            $id = Uuid::v4();
            Db::transaction($pdo, static function (PDO $db) use ($auth, $id, $name): void {
                self::assertNameFree($db, $name, $id);
                ChangeLog::track($db, 'koorda', ['id' => $id]);
                Db::query($db, 'INSERT INTO koorda(id, name, created_by) VALUES (?, ?, ?)', [$id, $name, $auth['user']['id']]);
                Helpers::audit($db, $auth, 'create', 'koorda', $id, ['name' => $name]);
            });
            return ['status' => 201, 'json' => ['koorda' => ['id' => $id, 'name' => $name]]];
        }];

        // Rute dengan nama tetap didaftarkan sebelum rute {id}.
        $routes[] = ['PUT', '#^/api/koorda/regions$#', static function (array $req) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, self::ROLES);
            $regions = $req['body']['regions'] ?? null;
            if (!is_array($regions) || $regions === [] || count($regions) > 1000) {
                throw new ApiError(400, 'Pilih 1 sampai 1.000 wilayah.');
            }
            $rows = [];
            foreach ($regions as $region) {
                $region = is_array($region) ? $region : [];
                $regency = (string) Domain::cleanText($region['regency'] ?? null, 120, 'Kabupaten', false);
                $district = Domain::cleanText($region['district'] ?? null, 120, 'Kecamatan');
                $village = $district === null ? null : Domain::cleanText($region['village'] ?? null, 120, 'Desa');
                $rows[Domain::regionKey($regency, $district, $village)] = [$regency, $district, $village];
            }
            Db::transaction($pdo, static function (PDO $db) use ($auth, $req, $rows): void {
                $koordaId = self::assertExists($db, $req['body']['koordaId'] ?? null);
                $keys = array_map('strval', array_keys($rows));
                ChangeLog::track($db, 'koorda_regions', ['region_key' => $keys]);
                Db::query($db, 'DELETE FROM koorda_regions WHERE region_key IN (' . Db::placeholders(count($keys)) . ')', $keys);
                if ($koordaId !== null) {
                    foreach ($rows as $key => [$regency, $district, $village]) {
                        Db::query(
                            $db,
                            'INSERT INTO koorda_regions(region_key, koorda_id, regency, district, village) VALUES (?,?,?,?,?)',
                            [(string) $key, $koordaId, $regency, $district, $village]
                        );
                    }
                }
                Helpers::audit($db, $auth, 'update_regions', 'koorda', $koordaId, ['regionCount' => count($rows)]);
            });
            return ['status' => 204];
        }];

        $routes[] = ['PUT', '#^/api/koorda/members$#', static function (array $req) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, self::ROLES);
            $ids = is_array($req['body']['studentIds'] ?? null)
                ? array_values(array_unique(array_filter($req['body']['studentIds'], 'is_string')))
                : [];
            if ($ids === [] || count($ids) > 1000) {
                throw new ApiError(400, 'Pilih 1 sampai 1.000 alumni.');
            }
            Db::transaction($pdo, static function (PDO $db) use ($auth, $req, $ids): void {
                $koordaId = self::assertExists($db, $req['body']['koordaId'] ?? null);
                $in = Db::placeholders(count($ids));
                $found = Db::fetchOne(
                    $db,
                    "SELECT COUNT(*) AS count FROM students WHERE id IN ({$in}) AND status = 'alumni' AND archived_at IS NULL",
                    $ids
                );
                if ((int) $found['count'] !== count($ids)) {
                    throw new ApiError(409, 'Sebagian data yang dipilih bukan alumni aktif. Muat ulang daftar.');
                }
                ChangeLog::track($db, 'koorda_members', ['student_id' => $ids]);
                Db::query($db, "DELETE FROM koorda_members WHERE student_id IN ({$in})", $ids);
                if ($koordaId !== null) {
                    foreach ($ids as $id) {
                        Db::query($db, 'INSERT INTO koorda_members(student_id, koorda_id) VALUES (?, ?)', [$id, $koordaId]);
                    }
                }
                Helpers::audit($db, $auth, 'update_members', 'koorda', $koordaId, ['memberCount' => count($ids)]);
            });
            return ['status' => 204];
        }];

        $routes[] = ['GET', '#^/api/koorda/export$#', static function (array $req) use ($pdo): array {
            Auth::requireRoles($req['auth'], self::ROLES);
            $wanted = (string) ($req['query']['koordaId'] ?? 'all');
            $data = self::load($pdo);
            $names = array_column($data['koorda'], 'name', 'id');
            $rows = [['Koorda', 'No. Induk', 'Nama', 'Jenis Kelamin', 'Kontak', 'Alamat', 'Desa', 'Kecamatan', 'Kabupaten', 'Provinsi', 'Sumber Alamat', 'Sudah Wafat']];
            foreach ($data['alumni'] as $student) {
                $koordaId = $student['koorda']['koordaId'];
                if ($wanted !== 'all' && $wanted !== ($koordaId ?? 'none')) {
                    continue;
                }
                $estimate = $student['koorda']['isEstimate'];
                $prefix = $estimate ? '' : 'current_';
                $rows[] = array_map('strval', [
                    $names[$koordaId] ?? 'Belum masuk koorda',
                    $student['nis'],
                    $student['name'],
                    $student['gender'] === 'male' ? 'Putra' : 'Putri',
                    $student['alumni_contact'] ?? $student['parent_contact'] ?? '',
                    ($estimate ? $student['hamlet'] : $student['current_address']) ?? '',
                    $student["{$prefix}village"] ?? '',
                    $student["{$prefix}district"] ?? '',
                    $student["{$prefix}regency"] ?? '',
                    $student["{$prefix}province"] ?? '',
                    $estimate ? 'Alamat asal (perkiraan)' : 'Alamat sekarang',
                    (int) $student['is_deceased'] === 1 ? 'Wafat' : '',
                ]);
            }
            return [
                'status' => 200,
                'raw' => XlsxHelper::writeWorkbook('Koorda', $rows),
                'headers' => [
                    'Content-Disposition' => 'attachment; filename="koorda-' . gmdate('Y-m-d') . '.xlsx"',
                    'Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                ],
            ];
        }];

        $routes[] = ['PATCH', '#^/api/koorda/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, self::ROLES);
            $name = (string) Domain::cleanText($req['body']['name'] ?? null, 120, 'Nama koorda', false);
            Db::transaction($pdo, static function (PDO $db) use ($auth, $params, $name): void {
                $id = (string) self::assertExists($db, $params[0]);
                self::assertNameFree($db, $name, $id);
                ChangeLog::track($db, 'koorda', ['id' => $id]);
                Db::query($db, 'UPDATE koorda SET name = ? WHERE id = ?', [$name, $id]);
                Helpers::audit($db, $auth, 'update', 'koorda', $id, ['name' => $name]);
            });
            return ['status' => 204];
        }];

        $routes[] = ['DELETE', '#^/api/koorda/([^/]+)$#', static function (array $req, array $params) use ($pdo): array {
            $auth = Auth::requireCsrf($req['auth']);
            Auth::requireRoles($auth, self::ROLES);
            Db::transaction($pdo, static function (PDO $db) use ($auth, $params): void {
                $id = (string) self::assertExists($db, $params[0]);
                ChangeLog::track($db, 'koorda', ['id' => $id]);
                ChangeLog::track($db, 'koorda_regions', ['koorda_id' => $id]);
                ChangeLog::track($db, 'koorda_members', ['koorda_id' => $id]);
                Db::query($db, 'DELETE FROM koorda WHERE id = ?', [$id]);
                Helpers::audit($db, $auth, 'delete', 'koorda', $id);
            });
            return ['status' => 204];
        }];
    }
}
