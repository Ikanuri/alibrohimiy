<?php

declare(strict_types=1);

require_once dirname(__DIR__) . '/src/Autoload.php';

use App\Db;
use App\Env;
use App\Uuid;

try {
    Env::load(dirname(__DIR__) . '/.env');

    $email = strtolower(trim((string) (Env::get('BOOTSTRAP_ADMIN_EMAIL') ?? '')));
    $password = (string) (Env::get('BOOTSTRAP_ADMIN_PASSWORD') ?? '');
    $displayName = trim((string) (Env::get('BOOTSTRAP_ADMIN_NAME') ?? ''));

    if ($email === '' || !preg_match('/^[^\s@]+@[^\s@]+\.[^\s@]+$/', $email)) {
        throw new RuntimeException('Set a valid BOOTSTRAP_ADMIN_EMAIL in the environment.');
    }
    if (mb_strlen($password, 'UTF-8') < 16 || strlen($password) > 72) {
        throw new RuntimeException('BOOTSTRAP_ADMIN_PASSWORD must contain 16 to 72 UTF-8 bytes.');
    }

    $passwordHash = password_hash($password, PASSWORD_BCRYPT, ['cost' => 12]);
    $pdo = Db::connect();

    Db::transaction($pdo, static function (PDO $db) use ($email, $displayName, $passwordHash): void {
        Db::withAdvisoryLock($db, 'alibrohimiy:bootstrap-admin', static function () use ($db, $email, $displayName, $passwordHash): void {
            $existing = Db::fetchOne($db, "SELECT 1 AS ok FROM app_users WHERE role = 'superadmin' LIMIT 1");
            if ($existing !== null) {
                throw new RuntimeException('A super admin already exists. Use the user-management API instead.');
            }
            Db::query(
                $db,
                "INSERT INTO app_users(id, email, display_name, password_hash, role)
                 VALUES (?, ?, ?, ?, 'superadmin')",
                [Uuid::v4(), $email, $displayName !== '' ? $displayName : $email, $passwordHash]
            );
        });
    });

    echo "Created initial super admin: {$email}\n";
} catch (Throwable $e) {
    fwrite(STDERR, 'Super-admin bootstrap failed. ' . $e->getMessage() . "\n");
    exit(1);
} finally {
    Db::disconnect();
}
