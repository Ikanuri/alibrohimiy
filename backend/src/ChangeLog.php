<?php

declare(strict_types=1);

namespace App;

use PDO;

/**
 * Merekam nilai lama dan baru dari baris yang diubah dalam satu permintaan.
 *
 * Pemakaian: panggil track() SEBELUM mengubah data, lalu Helpers::audit() SESUDAHNYA.
 * audit() membandingkan keadaan baris dan menyimpan selisihnya di audit_log.changes.
 */
final class ChangeLog
{
    /** Kunci utama tiap tabel yang perubahannya dapat dibatalkan. */
    public const TABLES = [
        'students' => ['id'],
        'student_residences' => ['id'],
        'student_placement_history' => ['id'],
        'student_promotions' => ['id'],
        'class_groups' => ['id'],
        'class_levels' => ['id'],
        'rooms' => ['id'],
        'fan_weights' => ['id'],
        'exams' => ['id'],
        'exam_participants' => ['exam_id', 'student_id'],
        'exam_scores' => ['id'],
        'teacher_comments' => ['id'],
        'finance_policies' => ['academic_year'],
        'fee_types' => ['id'],
        'student_families' => ['id'],
        'student_family_members' => ['family_id', 'student_id'],
        'student_charges' => ['id'],
        'payments' => ['id'],
        'savings_transactions' => ['id'],
        'app_users' => ['id'],
        'koorda' => ['id'],
        'koorda_regions' => ['region_key'],
        'koorda_members' => ['student_id'],
        'card_templates' => ['id'],
        'letter_templates' => ['id'],
    ];

    /** Tidak pernah disalin ke log: rahasia, atau kolom yang dihitung database. */
    private const HIDDEN = ['password_hash', 'failed_login_attempts', 'locked_until', 'password_changed_at', 'class_level_key'];

    /** Tidak dianggap sebagai perubahan. */
    public const BOOKKEEPING = ['updated_at', 'updated_by', 'created_at', 'created_by', 'linked_at', 'linked_by'];

    /** Kolom yang hanya masuk akal bila dikembalikan bersama-sama. */
    public const GROUPS = [
        'students' => [
            'address' => ['province_code', 'province', 'regency_code', 'regency', 'district_code', 'district', 'village_code', 'village', 'hamlet'],
            'current_address' => [
                'current_province_code', 'current_province', 'current_regency_code', 'current_regency',
                'current_district_code', 'current_district', 'current_village_code', 'current_village', 'current_address',
            ],
            'nis' => ['nis', 'gender', 'entry_hijri', 'entry_gregorian'],
            'family_card' => ['family_card_status', 'family_card_verified_at', 'family_card_verified_by', 'family_card_note'],
            'departure' => ['departure_date', 'departure_is_estimate'],
            'archive' => ['archived_at', 'archived_by'],
        ],
        'exams' => ['subject' => ['name', 'exam_type', 'subject_name']],
        'fan_weights' => ['weights' => ['core_percent', 'non_core_percent']],
        'fee_types' => ['discount' => ['sibling_discount_eligible', 'sibling_discount_percent']],
        'finance_policies' => ['dates' => ['academic_start', 'academic_end']],
        'student_charges' => ['amount' => ['amount_due', 'amount_waived', 'manual_override', 'adjustment_reason']],
        'payments' => ['void' => ['voided_at', 'voided_by']],
    ];

    /** @var list<array{table: string, where: array, before: array<string, array>}> */
    private static array $tracked = [];
    private static ?string $batchId = null;

    public static function reset(): void
    {
        self::$tracked = [];
    }

    /** Peristiwa audit berikutnya diberi kode kelompok yang sama (misalnya satu impor Excel). */
    public static function setBatch(?string $batchId): void
    {
        self::$batchId = $batchId;
    }

    public static function batchId(): ?string
    {
        return self::$batchId;
    }

    /** @param array<string, mixed> $where kolom => nilai, atau kolom => daftar nilai */
    public static function track(PDO $db, string $table, array $where): void
    {
        self::$tracked[] = [
            'table' => $table,
            'where' => $where,
            'before' => self::fetchKeyed($db, $table, $where),
        ];
    }

    /** @return list<array> */
    public static function collect(PDO $db): array
    {
        $changes = [];
        $seen = [];
        foreach (self::$tracked as $entry) {
            $table = $entry['table'];
            $after = self::fetchKeyed($db, $table, $entry['where']);
            foreach ($entry['before'] as $key => $row) {
                if (isset($seen["{$table}:{$key}"])) {
                    continue;
                }
                $seen["{$table}:{$key}"] = true;
                $now = $after[$key] ?? self::fetchRow($db, $table, self::keyOf($table, $row));
                if ($now === null) {
                    $changes[] = ['table' => $table, 'type' => 'delete', 'key' => self::keyOf($table, $row), 'row' => $row];
                    continue;
                }
                $columns = self::diff($table, $row, $now);
                if ($columns !== []) {
                    $changes[] = ['table' => $table, 'type' => 'update', 'key' => self::keyOf($table, $row), 'columns' => $columns];
                }
            }
            foreach ($after as $key => $row) {
                if (!isset($seen["{$table}:{$key}"])) {
                    $seen["{$table}:{$key}"] = true;
                    $changes[] = ['table' => $table, 'type' => 'insert', 'key' => self::keyOf($table, $row), 'row' => $row];
                }
            }
        }
        self::reset();
        return $changes;
    }

    /** @return array<string, array{from: mixed, to: mixed}> */
    public static function diff(string $table, array $before, array $after): array
    {
        $changed = [];
        foreach ($after as $column => $value) {
            if (!in_array($column, self::BOOKKEEPING, true) && !self::same($before[$column] ?? null, $value)) {
                $changed[$column] = true;
            }
        }
        foreach (self::GROUPS[$table] ?? [] as $columns) {
            if (array_intersect_key(array_flip($columns), $changed) !== []) {
                foreach ($columns as $column) {
                    if (array_key_exists($column, $after)) {
                        $changed[$column] = true;
                    }
                }
            }
        }
        $result = [];
        foreach (array_keys($changed) as $column) {
            $result[$column] = ['from' => $before[$column] ?? null, 'to' => $after[$column] ?? null];
        }
        return $result;
    }

    public static function same(mixed $a, mixed $b): bool
    {
        return $a === null || $b === null ? $a === $b : (string) $a === (string) $b;
    }

    public static function keyOf(string $table, array $row): array
    {
        return array_intersect_key($row, array_flip(self::TABLES[$table]));
    }

    public static function fetchRow(PDO $db, string $table, array $key, bool $lock = false): ?array
    {
        [$sql, $values] = self::whereSql($table, $key);
        $row = Db::fetchOne($db, "SELECT * FROM {$table} WHERE {$sql}" . ($lock ? ' FOR UPDATE' : ''), $values);
        return $row === null ? null : array_diff_key($row, array_flip(self::HIDDEN));
    }

    /** @return array{0: string, 1: list<mixed>} */
    public static function whereSql(string $table, array $where): array
    {
        if (!isset(self::TABLES[$table]) || $where === []) {
            throw new \LogicException("Tabel {$table} tidak dapat dilacak.");
        }
        $parts = [];
        $values = [];
        foreach ($where as $column => $value) {
            if (!preg_match('/^[a-z_]+$/', (string) $column)) {
                throw new \LogicException('Nama kolom tidak valid.');
            }
            if (is_array($value)) {
                $parts[] = $value === [] ? '1 = 0' : "{$column} IN (" . Db::placeholders(count($value)) . ')';
                array_push($values, ...array_values($value));
            } else {
                $parts[] = "{$column} <=> ?";
                $values[] = $value;
            }
        }
        return [implode(' AND ', $parts), $values];
    }

    /** @return array<string, array> */
    private static function fetchKeyed(PDO $db, string $table, array $where): array
    {
        [$sql, $values] = self::whereSql($table, $where);
        $result = [];
        foreach (Db::fetchAll($db, "SELECT * FROM {$table} WHERE {$sql}", $values) as $row) {
            $row = array_diff_key($row, array_flip(self::HIDDEN));
            $result[implode('|', self::keyOf($table, $row))] = $row;
        }
        return $result;
    }
}
