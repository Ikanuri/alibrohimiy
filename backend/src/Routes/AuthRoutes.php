<?php

declare(strict_types=1);

namespace App\Routes;

use App\ApiError;
use App\Auth;
use App\Db;
use App\Env;
use App\Helpers;
use App\RateLimiter;
use PDO;

final class AuthRoutes
{
    private const DUMMY_HASH = '$2y$12$invalidlogintimingequalizerxxxxxxxxxxxxxxxxxxxxxxxxxxxx';

    public static function register(array &$routes, PDO $pdo, int $sessionHours, bool $secureCookie): void
    {
        $routes[] = ['POST', '#^/api/auth/login$#', static function (array $req) use ($pdo, $sessionHours, $secureCookie): array {
            RateLimiter::check(
                $pdo,
                'login',
                Helpers::getClientIp(),
                10,
                15 * 60,
                'Terlalu banyak percobaan masuk. Silakan coba kembali nanti.'
            );

            $body = $req['body'];
            $email = Helpers::validateEmail($body['email'] ?? null);
            $password = $body['password'] ?? null;
            if (!is_string($password) || strlen($password) > 72) {
                throw new ApiError(400, 'Email atau kata sandi tidak valid.');
            }

            $user = Db::fetchOne($pdo, 'SELECT * FROM app_users WHERE email = ?', [$email]);
            $matches = password_verify($password, $user !== null ? $user['password_hash'] : self::DUMMY_HASH);
            $locked = false;
            if ($user !== null && $user['locked_until'] !== null) {
                $lockedTs = strtotime($user['locked_until'] . ' UTC');
                $locked = $lockedTs !== false && $lockedTs > time();
            }

            if ($user === null || !$matches || (int) $user['is_active'] !== 1 || $locked) {
                if ($user !== null && !$matches) {
                    Db::query(
                        $pdo,
                        'UPDATE app_users
                         SET failed_login_attempts = failed_login_attempts + 1,
                             locked_until = CASE
                               WHEN failed_login_attempts + 1 >= 5 THEN DATE_ADD(NOW(3), INTERVAL 15 MINUTE)
                               ELSE locked_until
                             END
                         WHERE id = ?',
                        [$user['id']]
                    );
                }
                throw new ApiError(401, 'Email atau kata sandi tidak valid.');
            }

            $token = bin2hex(random_bytes(32));
            $csrfToken = bin2hex(random_bytes(32));
            $tokenHash = Auth::hashToken($token);

            Db::transaction($pdo, static function (PDO $db) use ($user, $tokenHash, $csrfToken, $sessionHours): void {
                Db::query(
                    $db,
                    'UPDATE app_users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?',
                    [$user['id']]
                );
                Db::query($db, 'DELETE FROM user_sessions WHERE expires_at <= NOW(3)');
                Db::query(
                    $db,
                    'INSERT INTO user_sessions(token_hash, user_id, csrf_token, expires_at)
                     VALUES (?, ?, ?, DATE_ADD(NOW(3), INTERVAL ? HOUR))',
                    [$tokenHash, $user['id'], $csrfToken, $sessionHours]
                );
                Helpers::audit($db, null, 'login', 'app_user', $user['id'], [], $user['id']);
            });

            Auth::setSessionCookie($token, $sessionHours * 3600, $secureCookie);
            return [
                'status' => 200,
                'json' => [
                    'user' => [
                        'id' => $user['id'],
                        'email' => $user['email'],
                        'displayName' => $user['display_name'],
                        'role' => $user['role'],
                    ],
                    'csrfToken' => $csrfToken,
                ],
            ];
        }];

        $routes[] = ['GET', '#^/api/auth/me$#', static function (array $req): array {
            $auth = Auth::requireAuth($req['auth']);
            return [
                'status' => 200,
                'json' => [
                    'user' => $auth['user'],
                    'csrfToken' => $auth['csrfToken'],
                ],
            ];
        }];

        $routes[] = ['POST', '#^/api/auth/logout$#', static function (array $req) use ($pdo, $secureCookie): array {
            $auth = Auth::requireCsrf($req['auth']);
            Db::transaction($pdo, static function (PDO $db) use ($auth): void {
                Db::query($db, 'DELETE FROM user_sessions WHERE token_hash = ?', [$auth['sessionHash']]);
                Helpers::audit($db, $auth, 'logout', 'app_user', $auth['user']['id']);
            });
            Auth::clearSessionCookie($secureCookie);
            return ['status' => 204];
        }];

        $routes[] = ['POST', '#^/api/auth/change-password$#', static function (array $req) use ($pdo, $secureCookie): array {
            $auth = Auth::requireCsrf($req['auth']);
            $body = $req['body'];
            $currentPassword = $body['currentPassword'] ?? null;
            $newPassword = Helpers::validatePassword($body['newPassword'] ?? null, 'Kata sandi baru');
            if (!is_string($currentPassword) || strlen($currentPassword) > 72) {
                throw new ApiError(400, 'Kata sandi saat ini tidak sesuai.');
            }

            $row = Db::fetchOne($pdo, 'SELECT password_hash FROM app_users WHERE id = ?', [$auth['user']['id']]);
            if ($row === null || !password_verify($currentPassword, $row['password_hash'])) {
                throw new ApiError(400, 'Kata sandi saat ini tidak sesuai.');
            }

            $passwordHash = password_hash($newPassword, PASSWORD_BCRYPT, ['cost' => 12]);
            Db::transaction($pdo, static function (PDO $db) use ($auth, $passwordHash): void {
                Db::query(
                    $db,
                    'UPDATE app_users SET password_hash = ?, password_changed_at = NOW(3) WHERE id = ?',
                    [$passwordHash, $auth['user']['id']]
                );
                Db::query($db, 'DELETE FROM user_sessions WHERE user_id = ?', [$auth['user']['id']]);
                Helpers::audit($db, $auth, 'change_password', 'app_user', $auth['user']['id']);
            });

            Auth::clearSessionCookie($secureCookie);
            return ['status' => 204];
        }];
    }
}
