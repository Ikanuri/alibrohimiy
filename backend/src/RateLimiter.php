<?php

declare(strict_types=1);

namespace App;

use PDO;

final class RateLimiter
{
    public static function check(
        PDO $pdo,
        string $bucket,
        string $key,
        int $limit,
        int $windowSeconds,
        string $errorMessage
    ): void {
        $rateKey = substr($bucket . ':' . hash('sha256', $key), 0, 128);

        Db::transaction($pdo, static function (PDO $db) use ($rateKey, $limit, $windowSeconds, $errorMessage): void {
            $row = Db::fetchOne(
                $db,
                'SELECT hits, reset_at <= NOW(3) AS is_expired FROM rate_limits WHERE rate_key = ? FOR UPDATE',
                [$rateKey]
            );

            if ($row === null || (int) $row['is_expired'] === 1) {
                Db::query(
                    $db,
                    'INSERT INTO rate_limits(rate_key, hits, reset_at)
                     VALUES (?, 1, DATE_ADD(NOW(3), INTERVAL ? SECOND))
                     ON DUPLICATE KEY UPDATE hits = 1, reset_at = DATE_ADD(NOW(3), INTERVAL ? SECOND)',
                    [$rateKey, $windowSeconds, $windowSeconds]
                );
                return;
            }

            if ((int) $row['hits'] >= $limit) {
                throw new ApiError(429, $errorMessage);
            }

            Db::query(
                $db,
                'UPDATE rate_limits SET hits = hits + 1 WHERE rate_key = ?',
                [$rateKey]
            );
        });

        if (random_int(1, 100) === 1) {
            try {
                Db::query($pdo, 'DELETE FROM rate_limits WHERE reset_at < NOW(3) LIMIT 100');
            } catch (\Throwable) {
                // Opportunistic cleanup
            }
        }
    }
}
