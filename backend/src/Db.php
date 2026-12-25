<?php

declare(strict_types=1);

namespace App;

use PDO;
use PDOException;
use PDOStatement;

final class Db
{
    private static ?PDO $pdo = null;

    public static function connect(): PDO
    {
        if (self::$pdo !== null) {
            return self::$pdo;
        }

        $dsn = null;
        $user = Env::get('DB_USER', 'alibrohimiy');
        $password = Env::get('DB_PASSWORD', '');
        $charset = Env::get('DB_CHARSET', 'utf8mb4');

        $databaseUrl = Env::get('DATABASE_URL');
        if ($databaseUrl !== null && $databaseUrl !== '') {
            $parts = parse_url($databaseUrl);
            if ($parts === false || ($parts['scheme'] ?? '') !== 'mysql') {
                throw new \RuntimeException('DATABASE_URL must use mysql:// scheme.');
            }
            $host = $parts['host'] ?? '127.0.0.1';
            $port = (int) ($parts['port'] ?? 3306);
            $dbName = ltrim($parts['path'] ?? '', '/');
            $user = isset($parts['user']) ? urldecode($parts['user']) : $user;
            $password = isset($parts['pass']) ? urldecode($parts['pass']) : $password;
            $dsn = "mysql:host={$host};port={$port};dbname={$dbName};charset={$charset}";
        } else {
            $host = Env::get('DB_HOST', '127.0.0.1');
            $port = (int) Env::get('DB_PORT', '3306');
            $dbName = Env::get('DB_NAME', 'alibrohimiy');
            $dsn = "mysql:host={$host};port={$port};dbname={$dbName};charset={$charset}";
        }

        $options = [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_STRINGIFY_FETCHES => false,
        ];

        $sslCa = Env::get('DB_SSL_CA');
        if ($sslCa !== null && $sslCa !== '' && defined('PDO::MYSQL_ATTR_SSL_CA')) {
            $options[PDO::MYSQL_ATTR_SSL_CA] = $sslCa;
        }

        $pdo = new PDO($dsn, (string) $user, (string) $password, $options);
        $pdo->exec("SET time_zone = '+00:00'");
        $pdo->exec("SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci");

        self::$pdo = $pdo;
        return $pdo;
    }

    public static function disconnect(): void
    {
        self::$pdo = null;
    }

    public static function query(PDO $pdo, string $sql, array $params = []): PDOStatement
    {
        $stmt = $pdo->prepare($sql);
        foreach (array_values($params) as $index => $value) {
            $pos = $index + 1;
            if ($value === null) {
                $stmt->bindValue($pos, null, PDO::PARAM_NULL);
            } elseif (is_bool($value)) {
                $stmt->bindValue($pos, $value ? 1 : 0, PDO::PARAM_INT);
            } elseif (is_int($value)) {
                $stmt->bindValue($pos, $value, PDO::PARAM_INT);
            } else {
                $stmt->bindValue($pos, (string) $value, PDO::PARAM_STR);
            }
        }
        $stmt->execute();
        return $stmt;
    }

    public static function fetchOne(PDO $pdo, string $sql, array $params = []): ?array
    {
        $stmt = self::query($pdo, $sql, $params);
        $row = $stmt->fetch();
        return $row === false ? null : $row;
    }

    public static function fetchAll(PDO $pdo, string $sql, array $params = []): array
    {
        $stmt = self::query($pdo, $sql, $params);
        return $stmt->fetchAll();
    }

    /**
     * @template T
     * @param callable(PDO): T $work
     * @return T
     */
    public static function transaction(PDO $pdo, callable $work): mixed
    {
        ChangeLog::reset();
        $pdo->beginTransaction();
        try {
            $result = $work($pdo);
            if ($pdo->inTransaction()) {
                $pdo->commit();
            }
            return $result;
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    /**
     * @template T
     * @param callable(): T $work
     * @return T
     */
    public static function withAdvisoryLock(PDO $pdo, string $lockName, callable $work, int $timeoutSeconds = 10): mixed
    {
        $row = self::fetchOne($pdo, 'SELECT GET_LOCK(?, ?) AS acquired', [$lockName, $timeoutSeconds]);
        if ((int) ($row['acquired'] ?? 0) !== 1) {
            throw new ApiError(503, 'Sistem sedang sibuk memproses antrean. Silakan coba lagi.');
        }
        try {
            return $work();
        } finally {
            try {
                self::query($pdo, 'SELECT RELEASE_LOCK(?)', [$lockName]);
            } catch (PDOException) {
                // Ignore cleanup failure when connection is already closing
            }
        }
    }

    public static function placeholders(int $count): string
    {
        if ($count <= 0) {
            return '';
        }
        return implode(',', array_fill(0, $count, '?'));
    }
}
