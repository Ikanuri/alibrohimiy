<?php

declare(strict_types=1);

namespace App;

use PDO;

final class Auth
{
    public const COOKIE_NAME = 'ppai_session';

    public static function hashToken(string $token): string
    {
        return hash('sha256', $token);
    }

    public static function setSessionCookie(string $token, int $maxAge, bool $secure): void
    {
        setcookie(self::COOKIE_NAME, $token, [
            'expires' => time() + $maxAge,
            'path' => '/',
            'httponly' => true,
            'samesite' => 'Strict',
            'secure' => $secure,
        ]);
    }

    public static function clearSessionCookie(bool $secure): void
    {
        setcookie(self::COOKIE_NAME, '', [
            'expires' => time() - 3600,
            'path' => '/',
            'httponly' => true,
            'samesite' => 'Strict',
            'secure' => $secure,
        ]);
    }

    public static function loadAuthentication(PDO $pdo, int $sessionHours): ?array
    {
        $token = $_COOKIE[self::COOKIE_NAME] ?? null;
        if (!is_string($token) || !preg_match('/^[a-f0-9]{64}$/', $token)) {
            return null;
        }

        $row = Db::fetchOne(
            $pdo,
            'SELECT s.token_hash, s.csrf_token, u.id, u.email, u.display_name, u.role
             FROM user_sessions s
             JOIN app_users u ON u.id = s.user_id
             WHERE s.token_hash = ? AND s.expires_at > NOW(3) AND u.is_active = 1',
            [self::hashToken($token)]
        );
        if ($row === null) {
            return null;
        }

        Db::query(
            $pdo,
            'UPDATE user_sessions
             SET last_seen_at = NOW(3), expires_at = DATE_ADD(NOW(3), INTERVAL ? HOUR)
             WHERE token_hash = ?',
            [$sessionHours, $row['token_hash']]
        );

        return [
            'sessionHash' => $row['token_hash'],
            'csrfToken' => $row['csrf_token'],
            'user' => [
                'id' => $row['id'],
                'email' => $row['email'],
                'displayName' => $row['display_name'],
                'role' => $row['role'],
            ],
        ];
    }

    public static function requireAuth(?array $auth): array
    {
        if ($auth === null) {
            throw new ApiError(401, 'Silakan masuk terlebih dahulu.');
        }
        return $auth;
    }

    public static function requireRoles(?array $auth, array $roles): array
    {
        $session = self::requireAuth($auth);
        if (!in_array($session['user']['role'], $roles, true)) {
            throw new ApiError(403, 'Anda tidak memiliki izin untuk tindakan ini.');
        }
        return $session;
    }

    public static function requireCsrf(?array $auth): array
    {
        $session = self::requireAuth($auth);
        $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
        $rawOrigins = Env::get('APP_ORIGIN', '') ?? '';
        $expectedOrigins = array_values(array_filter(array_map('trim', explode(',', $rawOrigins))));
        if ($origin !== '' && count($expectedOrigins) > 0 && !in_array($origin, $expectedOrigins, true)) {
            throw new ApiError(403, 'Asal permintaan tidak diizinkan.');
        }

        $supplied = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
        if (!is_string($supplied) || !hash_equals($session['csrfToken'], $supplied)) {
            throw new ApiError(403, 'Token keamanan permintaan tidak valid.');
        }
        return $session;
    }
}
