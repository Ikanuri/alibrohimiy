<?php

declare(strict_types=1);

require_once dirname(__DIR__) . '/src/Autoload.php';

use App\Db;
use App\Env;

/**
 * Split a SQL migration file into individual statements while respecting quoted strings and comments.
 *
 * @return list<string>
 */
function splitSqlStatements(string $sql): array
{
    $statements = [];
    $buffer = '';
    $len = strlen($sql);
    $inSingle = false;
    $inDouble = false;
    $inLineComment = false;
    $inBlockComment = false;

    for ($i = 0; $i < $len; $i++) {
        $ch = $sql[$i];
        $next = $i + 1 < $len ? $sql[$i + 1] : '';

        if ($inLineComment) {
            if ($ch === "\n") {
                $inLineComment = false;
                $buffer .= $ch;
            }
            continue;
        }
        if ($inBlockComment) {
            if ($ch === '*' && $next === '/') {
                $inBlockComment = false;
                $i++;
            }
            continue;
        }

        if (!$inSingle && !$inDouble) {
            if ($ch === '-' && $next === '-') {
                $inLineComment = true;
                $i++;
                continue;
            }
            if ($ch === '/' && $next === '*') {
                $inBlockComment = true;
                $i++;
                continue;
            }
            if ($ch === ';') {
                $trimmed = trim($buffer);
                if ($trimmed !== '') {
                    $statements[] = $trimmed;
                }
                $buffer = '';
                continue;
            }
        }

        if ($ch === "'" && !$inDouble) {
            if ($inSingle && $next === "'") {
                $buffer .= "''";
                $i++;
                continue;
            }
            if ($inSingle && $i > 0 && $sql[$i - 1] === '\\') {
                $buffer .= $ch;
                continue;
            }
            $inSingle = !$inSingle;
        } elseif ($ch === '"' && !$inSingle) {
            if ($inDouble && $i > 0 && $sql[$i - 1] === '\\') {
                $buffer .= $ch;
                continue;
            }
            $inDouble = !$inDouble;
        }

        $buffer .= $ch;
    }

    $trimmed = trim($buffer);
    if ($trimmed !== '') {
        $statements[] = $trimmed;
    }
    return $statements;
}

try {
    Env::load(dirname(__DIR__) . '/.env');
    $pdo = Db::connect();

    Db::withAdvisoryLock($pdo, 'alibrohimiy:migrations', static function () use ($pdo): void {
        $pdo->exec(
            'CREATE TABLE IF NOT EXISTS schema_migrations (
               filename VARCHAR(255) PRIMARY KEY,
               applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
             ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
        );

        $dir = dirname(__DIR__) . '/sql';
        $entries = scandir($dir);
        if ($entries === false) {
            throw new RuntimeException("Unable to read migrations directory: {$dir}");
        }

        $filenames = array_values(array_filter(
            $entries,
            static fn (string $name): bool => (bool) preg_match('/^\d+_[a-z0-9_]+\.sql$/', $name)
        ));
        sort($filenames, SORT_STRING);

        foreach ($filenames as $filename) {
            $applied = Db::fetchOne($pdo, 'SELECT 1 AS ok FROM schema_migrations WHERE filename = ?', [$filename]);
            if ($applied !== null) {
                continue;
            }

            $sql = file_get_contents($dir . '/' . $filename);
            if ($sql === false) {
                throw new RuntimeException("Unable to read migration file: {$filename}");
            }

            foreach (splitSqlStatements($sql) as $statement) {
                $pdo->exec($statement);
            }

            Db::query($pdo, 'INSERT INTO schema_migrations(filename) VALUES (?)', [$filename]);
            echo "Applied migration {$filename}\n";
        }
    }, 30);
} catch (Throwable $e) {
    fwrite(STDERR, 'Database migration failed: ' . $e->getMessage() . "\n");
    exit(1);
} finally {
    Db::disconnect();
}
