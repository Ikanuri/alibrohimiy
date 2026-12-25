<?php

declare(strict_types=1);

namespace App;

use PDO;
use PDOException;

/**
 * Membatalkan perubahan yang tercatat di audit_log.changes.
 *
 * Hanya kolom yang diubah oleh peristiwa itu yang dikembalikan. Kolom yang sudah
 * diubah lagi sesudahnya menjadi "konflik" dan harus diputuskan super admin.
 */
final class Reverter
{
    /** Tabel untuk catatan lama yang masih memakai metadata before/after. */
    private const LEGACY_TABLES = [
        'exam' => 'exams',
        'fee_type' => 'fee_types',
        'exam_score' => 'exam_scores',
        'fan_weights' => 'fan_weights',
    ];

    private array $conflicts = [];
    private array $warnings = [];
    private array $chargeIds = [];
    private array $savingsStudentIds = [];
    private bool $usersTouched = false;
    private int $applied = 0;

    private function __construct(
        private readonly PDO $db,
        private readonly array $auth,
        private readonly array $decisions,
        private readonly bool $acknowledged,
    ) {
    }

    /**
     * @param array<string, string> $decisions id konflik => "restore" atau "keep"
     * @return array{applied: int, events: int}
     */
    public static function revert(PDO $pdo, array $auth, int $eventId, bool $wholeBatch, array $decisions, bool $acknowledged): array
    {
        try {
            return Db::transaction($pdo, static fn (PDO $db): array =>
                (new self($db, $auth, $decisions, $acknowledged))->run($eventId, $wholeBatch));
        } catch (PDOException $e) {
            throw match ((int) ($e->errorInfo[1] ?? 0)) {
                1451 => new ApiError(409, 'Data ini sudah dipakai oleh data lain (misalnya pembayaran atau nilai), sehingga tidak bisa ditarik. Batalkan dulu data yang memakainya.'),
                1452 => new ApiError(409, 'Data induknya sudah tidak ada. Batalkan dulu penghapusan data induknya.'),
                1062 => new ApiError(409, 'Nilai lama sudah dipakai oleh data lain, sehingga tidak bisa dikembalikan.'),
                default => $e,
            };
        }
    }

    public static function changesOf(array $event): array
    {
        if (!empty($event['changes'])) {
            $changes = json_decode((string) $event['changes'], true);
            return is_array($changes) ? $changes : [];
        }
        $metadata = json_decode((string) ($event['metadata'] ?? ''), true);
        $table = self::LEGACY_TABLES[$event['entity_type']] ?? null;
        if ($table === null || $event['action'] !== 'update' || !is_array($metadata)
            || ($metadata['reversible'] ?? false) !== true || !is_array($metadata['after'] ?? null)) {
            return [];
        }
        $key = ['id' => $event['entity_id']];
        if (!is_array($metadata['before'] ?? null)) {
            return [['table' => $table, 'type' => 'insert', 'key' => $key, 'row' => $metadata['after']]];
        }
        $columns = ChangeLog::diff($table, $metadata['before'], $metadata['after']);
        return $columns === [] ? [] : [['table' => $table, 'type' => 'update', 'key' => $key, 'columns' => $columns]];
    }

    /** @return array{applied: int, events: int} */
    private function run(int $eventId, bool $wholeBatch): array
    {
        $event = Db::fetchOne($this->db, 'SELECT * FROM audit_log WHERE id = ? FOR UPDATE', [$eventId]);
        if ($event === null) {
            throw new ApiError(404, 'Catatan audit tidak ditemukan.');
        }
        $events = [$event];
        if ($wholeBatch) {
            if ($event['batch_id'] === null) {
                throw new ApiError(400, 'Perubahan ini bukan bagian dari satu kelompok.');
            }
            $events = Db::fetchAll(
                $this->db,
                'SELECT * FROM audit_log
                 WHERE batch_id = ? AND reverted_by IS NULL AND changes IS NOT NULL ORDER BY id DESC FOR UPDATE',
                [$event['batch_id']]
            );
        } elseif ($event['reverted_by'] !== null) {
            throw new ApiError(409, 'Perubahan ini sudah pernah dibatalkan.');
        }

        $found = false;
        foreach ($events as $item) {
            $changes = self::changesOf($item);
            if ($changes !== []) {
                $found = true;
                $this->apply((int) $item['id'], $changes);
            }
        }
        if (!$found) {
            throw new ApiError(400, 'Perubahan ini tidak memiliki data yang cukup untuk dibatalkan.');
        }
        if ($this->conflicts !== [] || ($this->warnings !== [] && !$this->acknowledged)) {
            throw new ApiError(409, 'Periksa dulu sebelum perubahan ini dibatalkan.', [
                'conflicts' => $this->conflicts,
                'warnings' => array_values(array_unique($this->warnings)),
            ]);
        }
        if ($this->applied === 0) {
            throw new ApiError(400, 'Tidak ada yang perlu dikembalikan: datanya sudah sama dengan nilai lama, atau semua nilai sekarang dipertahankan.');
        }
        $this->checkConsistency();

        $ids = array_map(static fn (array $e): int => (int) $e['id'], $events);
        $revertId = Helpers::audit($this->db, $this->auth, 'revert', $event['entity_type'], $wholeBatch ? null : $event['entity_id'], [
            'revertsEventId' => $eventId,
            'revertsAction' => $event['action'],
            'eventCount' => count($ids),
        ]);
        foreach (array_chunk($ids, 500) as $chunk) {
            Db::query(
                $this->db,
                'UPDATE audit_log SET reverted_by = ? WHERE id IN (' . Db::placeholders(count($chunk)) . ')',
                [$revertId, ...$chunk]
            );
            // Membatalkan sebuah pembatalan membuat perubahan asalnya berlaku lagi, dan bisa dibatalkan lagi.
            Db::query(
                $this->db,
                'UPDATE audit_log SET reverted_by = NULL WHERE reverted_by IN (' . Db::placeholders(count($chunk)) . ')',
                $chunk
            );
        }
        return ['applied' => $this->applied, 'events' => count($ids)];
    }

    private function apply(int $eventId, array $changes): void
    {
        $rank = array_flip(array_keys(ChangeLog::TABLES));
        $byType = ['insert' => [], 'update' => [], 'delete' => []];
        foreach ($changes as $index => $change) {
            if (isset($rank[$change['table'] ?? ''], $byType[$change['type'] ?? ''])) {
                $byType[$change['type']][$index] = $change;
            }
        }
        $byRank = static fn (array $a, array $b): int => $rank[$a['table']] <=> $rank[$b['table']];

        // Tarik baris anak sebelum induknya; kembalikan baris induk sebelum anaknya.
        uasort($byType['insert'], static fn (array $a, array $b): int => $byRank($b, $a));
        uasort($byType['delete'], $byRank);
        foreach ($byType['insert'] as $change) {
            $this->undoInsert($change);
        }
        foreach ($byType['update'] as $index => $change) {
            $this->undoUpdate("{$eventId}:{$index}", $change);
        }
        foreach ($byType['delete'] as $change) {
            $this->undoDelete($change);
        }
    }

    private function undoUpdate(string $id, array $change): void
    {
        $table = $change['table'];
        $key = ChangeLog::keyOf($table, $change['key']);
        $current = ChangeLog::fetchRow($this->db, $table, $key, true);
        if ($current === null) {
            throw new ApiError(409, 'Data yang pernah diubah sekarang sudah dihapus. Batalkan dulu penghapusannya.');
        }

        $groups = ChangeLog::GROUPS[$table] ?? [];
        $units = [];
        foreach ($change['columns'] as $column => $values) {
            if (!array_key_exists($column, $current)) {
                continue;
            }
            $unit = $column;
            foreach ($groups as $name => $columns) {
                if (in_array($column, $columns, true)) {
                    $unit = $name;
                }
            }
            $units[$unit][$column] = $values;
        }

        $restore = [];
        foreach ($units as $unit => $columns) {
            $isFrom = true;
            $isTo = true;
            foreach ($columns as $column => $values) {
                if (str_ends_with($column, '_by')) {
                    continue; // akun pencatat bisa sudah dihapus; bukan penentu konflik
                }
                $isFrom = $isFrom && ChangeLog::same($current[$column], $values['from']);
                $isTo = $isTo && ChangeLog::same($current[$column], $values['to']);
            }
            if ($isFrom) {
                continue;
            }
            $decision = $this->decisions["{$id}:{$unit}"] ?? null;
            if ($isTo || $decision === 'restore') {
                foreach ($columns as $column => $values) {
                    $restore[$column] = $values['from'];
                }
            } elseif ($decision !== 'keep') {
                $this->conflicts[] = [
                    'id' => "{$id}:{$unit}",
                    'table' => $table,
                    'label' => $this->labelOf($table, $current),
                    'columns' => array_map(
                        static fn (string $column): array => ['column' => $column] + $columns[$column] + ['now' => $current[$column]],
                        array_keys($columns)
                    ),
                ];
            }
        }
        if ($restore !== []) {
            $this->updateRow($table, $current, $restore);
        }
    }

    private function undoInsert(array $change): void
    {
        $table = $change['table'];
        $key = ChangeLog::keyOf($table, $change['key']);
        $current = ChangeLog::fetchRow($this->db, $table, $key, true);
        if ($current === null) {
            return;
        }
        $label = $this->labelOf($table, $current);
        switch ($table) {
            case 'students':
                if ($current['archived_at'] !== null) {
                    return;
                }
                $used = Db::fetchOne(
                    $this->db,
                    'SELECT EXISTS(SELECT 1 FROM student_charges WHERE student_id = ?)
                         OR EXISTS(SELECT 1 FROM savings_transactions WHERE student_id = ?)
                         OR EXISTS(SELECT 1 FROM exam_scores WHERE student_id = ?) AS used',
                    [$current['id'], $current['id'], $current['id']]
                );
                if ((int) $used['used'] === 1) {
                    $this->warnings[] = "{$label} sudah punya tagihan, tabungan, atau nilai. Datanya tetap disimpan, tetapi ikut tersembunyi di arsip.";
                }
                $this->updateRow($table, $current, ['archived_at' => self::now(), 'archived_by' => $this->auth['user']['id']]);
                return;
            case 'payments':
                if ($current['voided_at'] === null) {
                    $this->updateRow($table, $current, ['voided_at' => self::now(), 'voided_by' => $this->auth['user']['id']]);
                }
                return;
            case 'savings_transactions':
                $this->insertSavingsCorrection($current);
                return;
            case 'app_users':
                if ((int) $current['is_active'] === 1) {
                    $this->updateRow($table, $current, ['is_active' => 0]);
                }
                return;
        }
        $edited = array_filter(
            ChangeLog::diff($table, $change['row'] ?? [], array_intersect_key($current, $change['row'] ?? [])),
            static fn (string $column): bool => !str_ends_with($column, '_by'),
            ARRAY_FILTER_USE_KEY
        );
        if ($edited !== []) {
            $this->warnings[] = "{$label} sudah diubah lagi sejak ditambahkan. Perubahan itu ikut hilang, tetapi tetap tercatat di log.";
        }
        ChangeLog::track($this->db, $table, $key);
        [$sql, $values] = ChangeLog::whereSql($table, $key);
        Db::query($this->db, "DELETE FROM {$table} WHERE {$sql}", $values);
        $this->applied++;
    }

    private function undoDelete(array $change): void
    {
        $table = $change['table'];
        $row = $change['row'];
        $key = ChangeLog::keyOf($table, $row);
        if (ChangeLog::fetchRow($this->db, $table, $key, true) !== null) {
            return;
        }
        foreach ($row as $column => $value) {
            if (!preg_match('/^[a-z_]+$/', (string) $column)) {
                throw new ApiError(400, 'Data pembatalan audit tidak valid.');
            }
            if ($value !== null && (str_ends_with($column, '_by') || $column === 'author_id')
                && Db::fetchOne($this->db, 'SELECT id FROM app_users WHERE id = ?', [$value]) === null) {
                $row[$column] = null;
            }
        }
        if ($table === 'app_users') {
            // Kata sandi tidak pernah disimpan di log: akun kembali dengan sandi acak dan harus direset.
            $row['password_hash'] = password_hash(bin2hex(random_bytes(24)), PASSWORD_BCRYPT, ['cost' => 12]);
            $this->warnings[] = 'Akun admin akan kembali tanpa kata sandi lamanya. Setelah ini, buat kata sandi baru lewat tombol reset.';
            $this->usersTouched = true;
        }
        ChangeLog::track($this->db, $table, $key);
        Db::query(
            $this->db,
            "INSERT INTO {$table}(" . implode(', ', array_keys($row)) . ') VALUES (' . Db::placeholders(count($row)) . ')',
            array_values($row)
        );
        $this->applied++;
    }

    private function updateRow(string $table, array $current, array $restore): void
    {
        foreach ($restore as $column => $value) {
            if ($value !== null && str_ends_with($column, '_by')
                && Db::fetchOne($this->db, 'SELECT id FROM app_users WHERE id = ?', [$value]) === null) {
                $restore[$column] = null;
            }
        }
        $key = ChangeLog::keyOf($table, $current);
        ChangeLog::track($this->db, $table, $key);
        $assignments = array_map(static fn (string $column): string => "{$column} = ?", array_keys($restore));
        $values = array_values($restore);
        if (array_key_exists('updated_at', $current)) {
            $assignments[] = 'updated_at = NOW(3)';
        }
        if (array_key_exists('updated_by', $current)) {
            $assignments[] = 'updated_by = ?';
            $values[] = $this->auth['user']['id'];
        }
        [$sql, $where] = ChangeLog::whereSql($table, $key);
        Db::query($this->db, "UPDATE {$table} SET " . implode(', ', $assignments) . " WHERE {$sql}", [...$values, ...$where]);
        $this->applied++;

        if ($table === 'students') {
            $after = ChangeLog::fetchRow($this->db, $table, $key);
            Helpers::recordStudentHistory($this->db, $current, $after, $this->auth['user']['id'], 'Pembatalan perubahan oleh super admin');
        } elseif ($table === 'student_charges') {
            $this->chargeIds[$current['id']] = true;
        } elseif ($table === 'payments') {
            $this->chargeIds[$current['charge_id']] = true;
        } elseif ($table === 'app_users') {
            $this->usersTouched = true;
            if (array_key_exists('is_active', $restore) && (int) $restore['is_active'] === 0) {
                Db::query($this->db, 'DELETE FROM user_sessions WHERE user_id = ?', [$current['id']]);
            }
        }
    }

    private function insertSavingsCorrection(array $original): void
    {
        $isCredit = in_array($original['transaction_type'], ['deposit', 'adjustment_credit'], true);
        $id = Uuid::v4();
        Db::fetchOne($this->db, 'SELECT id FROM students WHERE id = ? FOR UPDATE', [$original['student_id']]);
        ChangeLog::track($this->db, 'savings_transactions', ['id' => $id]);
        Db::query(
            $this->db,
            'INSERT INTO savings_transactions(id, student_id, transaction_type, amount, description, recorded_by)
             VALUES (?,?,?,?,?,?)',
            [
                $id, $original['student_id'], $isCredit ? 'adjustment_debit' : 'adjustment_credit', $original['amount'],
                mb_substr('Koreksi: ' . $original['description'], 0, 250, 'UTF-8'), $this->auth['user']['id'],
            ]
        );
        $this->savingsStudentIds[$original['student_id']] = true;
        $this->applied++;
    }

    private function checkConsistency(): void
    {
        foreach (array_keys($this->chargeIds) as $chargeId) {
            $row = Db::fetchOne(
                $this->db,
                'SELECT c.amount_due - c.amount_waived - COALESCE((
                   SELECT SUM(p.amount) FROM payments p WHERE p.charge_id = c.id AND p.voided_at IS NULL
                 ), 0) AS remaining FROM student_charges c WHERE c.id = ?',
                [$chargeId]
            );
            if ($row !== null && (int) $row['remaining'] < 0) {
                throw new ApiError(409, 'Jika dibatalkan, pembayaran akan melebihi tagihan. Batalkan dulu pembayaran yang terkait.');
            }
        }
        foreach (array_keys($this->savingsStudentIds) as $studentId) {
            if (Helpers::savingsBalance($this->db, $studentId) < 0) {
                throw new ApiError(409, 'Jika dibatalkan, saldo tabungan menjadi minus karena uangnya sudah dipakai.');
            }
        }
        if ($this->usersTouched) {
            $me = Db::fetchOne(
                $this->db,
                "SELECT id FROM app_users WHERE id = ? AND role = 'superadmin' AND is_active = 1",
                [$this->auth['user']['id']]
            );
            if ($me === null) {
                throw new ApiError(400, 'Akun yang sedang digunakan harus tetap menjadi super admin yang aktif.');
            }
        }
    }

    private function labelOf(string $table, array $row): string
    {
        if (isset($row['student_id']) && $table !== 'students') {
            $student = Db::fetchOne($this->db, 'SELECT name FROM students WHERE id = ?', [$row['student_id']]);
            return (string) ($student['name'] ?? '');
        }
        return (string) ($row['name'] ?? $row['family_name'] ?? $row['display_name'] ?? $row['receipt_number'] ?? 'Data ini');
    }

    private static function now(): string
    {
        return (new \DateTimeImmutable('now', new \DateTimeZone('UTC')))->format('Y-m-d H:i:s.v');
    }
}
