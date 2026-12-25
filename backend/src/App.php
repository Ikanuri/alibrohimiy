<?php

declare(strict_types=1);

namespace App;

use App\Routes\AdminRoutes;
use App\Routes\AuthRoutes;
use App\Routes\DocumentRoutes;
use App\Routes\EducationRoutes;
use App\Routes\FinanceRoutes;
use App\Routes\KoordaRoutes;
use App\Routes\StudentRoutes;
use PDOException;

final class App
{
    public static function handle(): void
    {
        Env::load(dirname(__DIR__) . '/.env');

        $secureCookie = Env::get('COOKIE_SECURE') === 'true';
        $sessionHours = max(1, (int) (Env::get('SESSION_HOURS', '8')));

        self::sendSecurityHeaders($secureCookie);

        $method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
        $uriPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';

        // Serve static frontend files if requested directly through PHP front controller
        if ($method === 'GET' && self::tryServeStatic($uriPath)) {
            return;
        }

        try {
            $pdo = Db::connect();

            if ($method === 'GET' && $uriPath === '/health') {
                Db::query($pdo, 'SELECT 1');
                self::sendJson(200, ['status' => 'ok', 'version' => self::version()]);
                return;
            }

            if (!str_starts_with($uriPath, '/api')) {
                http_response_code(404);
                header('Content-Type: text/plain; charset=utf-8');
                echo 'Not Found';
                return;
            }

            $auth = Auth::loadAuthentication($pdo, $sessionHours);
            $body = self::parseJsonBodyIfNeeded($method);

            $routes = [];
            AuthRoutes::register($routes, $pdo, $sessionHours, $secureCookie);
            AdminRoutes::register($routes, $pdo);
            StudentRoutes::register($routes, $pdo);
            EducationRoutes::register($routes, $pdo);
            FinanceRoutes::register($routes, $pdo);
            KoordaRoutes::register($routes, $pdo);
            DocumentRoutes::register($routes, $pdo);

            $req = [
                'method' => $method,
                'path' => $uriPath,
                'query' => $_GET,
                'body' => $body,
                'auth' => $auth,
            ];

            foreach ($routes as [$routeMethod, $pattern, $handler]) {
                if ($routeMethod !== $method) {
                    continue;
                }
                if (preg_match($pattern, $uriPath, $matches)) {
                    array_shift($matches);
                    $params = array_map('rawurldecode', $matches);
                    $response = $handler($req, $params);
                    $status = (int) ($response['status'] ?? 200);
                    foreach (($response['headers'] ?? []) as $hName => $hVal) {
                        header("{$hName}: {$hVal}");
                    }
                    if ($status === 204) {
                        http_response_code(204);
                        return;
                    }
                    if (array_key_exists('raw', $response)) {
                        http_response_code($status);
                        echo $response['raw'];
                        return;
                    }
                    self::sendJson($status, $response['json'] ?? (object) []);
                    return;
                }
            }

            throw new ApiError(404, 'Endpoint tidak ditemukan.');
        } catch (ApiError $e) {
            self::sendJson($e->status, ['error' => $e->getMessage()] + $e->details);
        } catch (PDOException $e) {
            $mysqlCode = (int) ($e->errorInfo[1] ?? 0);
            if ($mysqlCode === 1062) {
                self::sendJson(409, ['error' => 'Data bertabrakan dengan data yang sudah tersimpan.']);
                return;
            }
            if (in_array($mysqlCode, [1264, 1265, 1366, 1451, 1452, 3819], true)) {
                self::sendJson(400, ['error' => 'Data tidak sesuai dengan aturan sistem.']);
                return;
            }
            error_log('Unhandled database error: ' . $e->getMessage());
            self::sendJson(500, ['error' => 'Terjadi kesalahan pada server.']);
        } catch (\Throwable $e) {
            error_log('Unhandled API error: ' . $e->getMessage() . ' in ' . $e->getFile() . ':' . $e->getLine());
            self::sendJson(500, ['error' => 'Terjadi kesalahan pada server.']);
        }
    }

    private static function sendSecurityHeaders(bool $secureCookie): void
    {
        if (function_exists('header_remove')) {
            header_remove('X-Powered-By');
        }
        header('X-Content-Type-Options: nosniff');
        header('X-Frame-Options: SAMEORIGIN');
        header('Referrer-Policy: no-referrer');
        $csp = implode('; ', [
            "default-src 'self'",
            "base-uri 'self'",
            "form-action 'self'",
            "frame-ancestors 'self'",
            "img-src 'self' data: blob:",
            "object-src 'none'",
            "script-src 'self'",
            "style-src 'self' 'unsafe-inline'",
            "connect-src 'self'",
            ...($secureCookie ? ['upgrade-insecure-requests'] : []),
        ]);
        header("Content-Security-Policy: {$csp}");
    }

    private static function parseJsonBodyIfNeeded(string $method): array
    {
        if (!in_array($method, ['POST', 'PUT', 'PATCH'], true)) {
            return [];
        }
        $contentType = $_SERVER['CONTENT_TYPE'] ?? ($_SERVER['HTTP_CONTENT_TYPE'] ?? '');
        if (str_starts_with(strtolower($contentType), 'multipart/form-data')) {
            return [];
        }
        $raw = file_get_contents('php://input');
        if ($raw === false || trim($raw) === '') {
            return [];
        }
        if (strlen($raw) > 1048576) {
            throw new ApiError(413, 'Ukuran isi permintaan terlalu besar.');
        }
        $decoded = json_decode($raw, true);
        if (json_last_error() !== JSON_ERROR_NONE) {
            throw new ApiError(400, 'JSON tidak valid.');
        }
        if (!is_array($decoded) || str_starts_with(ltrim($raw), '[') || ($decoded !== [] && array_is_list($decoded))) {
            throw new ApiError(400, 'Isi permintaan harus berupa objek JSON.');
        }
        return $decoded;
    }

    /** Nomor versi aplikasi (SemVer) dari berkas VERSION di akar proyek. */
    public static function version(): string
    {
        $file = dirname(__DIR__, 2) . '/VERSION';
        return is_file($file) ? trim((string) file_get_contents($file)) : '';
    }

    private static function sendJson(int $status, mixed $payload): void
    {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
    }

    private static function tryServeStatic(string $uriPath): bool
    {
        $frontendRoot = dirname(__DIR__, 2);
        $publicRoot = dirname(__DIR__) . '/public';

        $map = [
            '/' => [$frontendRoot . '/index.html', 'text/html; charset=utf-8'],
            '/index.html' => [$frontendRoot . '/index.html', 'text/html; charset=utf-8'],
            '/app.js' => [$frontendRoot . '/app.js', 'application/javascript; charset=utf-8'],
            '/features.js' => [$frontendRoot . '/features.js', 'application/javascript; charset=utf-8'],
            '/style.css' => [$frontendRoot . '/style.css', 'text/css; charset=utf-8'],
            '/pondok-logo.jpg' => [$publicRoot . '/pondok-logo.jpg', 'image/jpeg'],
            '/js/xlsx.full.min.js' => [$publicRoot . '/js/xlsx.full.min.js', 'application/javascript; charset=utf-8'],
            '/fonts/nunito-v9-latin-regular.woff2' => [$publicRoot . '/fonts/nunito-v9-latin-regular.woff2', 'font/woff2'],
            '/fonts/nunito-v9-latin-600.woff2' => [$publicRoot . '/fonts/nunito-v9-latin-600.woff2', 'font/woff2'],
            '/fonts/nunito-v9-latin-700.woff2' => [$publicRoot . '/fonts/nunito-v9-latin-700.woff2', 'font/woff2'],
            '/fonts/nunito-v9-latin-800.woff2' => [$publicRoot . '/fonts/nunito-v9-latin-800.woff2', 'font/woff2'],
        ];

        if (!isset($map[$uriPath])) {
            return false;
        }
        [$filePath, $mime] = $map[$uriPath];
        if (!is_file($filePath)) {
            return false;
        }
        header("Content-Type: {$mime}");
        readfile($filePath);
        return true;
    }
}
