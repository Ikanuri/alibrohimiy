<?php

declare(strict_types=1);

require_once dirname(__DIR__) . '/src/Autoload.php';

use App\ApiError;
use App\ChangeLog;
use App\Domain;
use App\QrCode;
use App\Routes\KoordaRoutes;
use App\Uuid;
use App\XlsxHelper;

$passed = 0;
$failed = 0;

function runTest(string $name, callable $fn): void
{
    global $passed, $failed;
    try {
        $fn();
        $passed++;
        echo "PASS: {$name}\n";
    } catch (Throwable $e) {
        $failed++;
        fwrite(STDERR, "FAIL: {$name} - {$e->getMessage()}\n");
    }
}

function assertSameValue(mixed $expected, mixed $actual, string $msg = ''): void
{
    if ($expected !== $actual) {
        $exp = var_export($expected, true);
        $act = var_export($actual, true);
        throw new RuntimeException(($msg !== '' ? "{$msg}: " : '') . "Expected {$exp}, got {$act}");
    }
}

function assertThrowsApiError(callable $fn, int $expectedStatus): void
{
    try {
        $fn();
    } catch (ApiError $e) {
        assertSameValue($expectedStatus, $e->status, 'Unexpected ApiError status');
        return;
    }
    throw new RuntimeException("Expected ApiError({$expectedStatus}) but nothing was thrown.");
}

runTest('NIS uses gender-coded blocks and rolls over after 999', static function (): void {
    assertSameValue('14440000', Domain::formatNis('1444', 'male', 0));
    assertSameValue('14440999', Domain::formatNis('1444', 'male', 999));
    assertSameValue('14442000', Domain::formatNis('1444', 'male', 1000));
    assertSameValue('14441999', Domain::formatNis('1444', 'female', 999));
    assertSameValue('14443000', Domain::formatNis('1444', 'female', 1000));
});

runTest('NIS allocation reuses the first missing number without renumbering others', static function (): void {
    $records = [
        ['nis' => '14410000', 'gender' => 'male'],
        ['nis' => '14410002', 'gender' => 'male'],
        ['nis' => '14410003', 'gender' => 'male'],
        ['nis' => '14411000', 'gender' => 'female'],
    ];
    $ordinal = Domain::lowestAvailableNisOrdinal($records, '1441', 'male');
    assertSameValue(1, $ordinal);
    assertSameValue('14410001', Domain::formatNis('1441', 'male', $ordinal));
    assertSameValue('14410002', $records[1]['nis']);
    assertSameValue('14410003', $records[2]['nis']);
    assertSameValue(1, Domain::lowestAvailableNisOrdinal($records, '1441', 'female'));
});

runTest('NIS history reserves existing numbers while deleted records free theirs', static function (): void {
    $records = [
        ['nis' => '14420000', 'gender' => 'male'],
        ['nis' => '14420001', 'gender' => 'male'],
        ['nis' => '14420003', 'gender' => 'male'],
    ];
    assertSameValue(2, Domain::lowestAvailableNisOrdinal($records, '1442', 'male'));
});

runTest('NIS keeps a unique extended format after all one-digit blocks are used', static function (): void {
    $maleNis = Domain::formatNis('1445', 'male', 5000);
    $femaleNis = Domain::formatNis('1445', 'female', 5000);
    assertSameValue('144505000', $maleNis);
    assertSameValue('144515000', $femaleNis);
    assertSameValue(5000, Domain::parseExistingOrdinal($maleNis, '1445', 'male'));
    assertSameValue(5000, Domain::parseExistingOrdinal($femaleNis, '1445', 'female'));
});

runTest('date validation accepts Hijri day 30 and rejects invalid day ranges', static function (): void {
    assertSameValue('1445-09-30', Domain::validateIsoDate('1445-09-30', 'Tanggal Hijriah', false, true));
    assertThrowsApiError(static fn () => Domain::validateIsoDate('1445-09-31', 'Tanggal Hijriah', false, true), 400);
    assertThrowsApiError(static fn () => Domain::validateIsoDate('2024-02-30', 'Tanggal Masehi'), 400);
});

runTest('academic year must contain two consecutive Hijri years', static function (): void {
    assertSameValue(true, Domain::validAcademicYear('1444-1445'));
    assertSameValue(false, Domain::validAcademicYear('1444-1446'));
    assertSameValue(false, Domain::validAcademicYear('1444'));
});

runTest('NIK is optional but must contain exactly 16 digits when supplied', static function (): void {
    assertSameValue(null, Domain::validateNik(null));
    assertSameValue(null, Domain::validateNik(''));
    assertSameValue('0012345678901234', Domain::validateNik('0012345678901234'));
    assertThrowsApiError(static fn () => Domain::validateNik('123456789012345'), 400);
    assertThrowsApiError(static fn () => Domain::validateNik('123456789012345a'), 400);
});

runTest('UUID v4 generates valid identifiers', static function (): void {
    $id = Uuid::v4();
    assertSameValue(true, Uuid::isValid($id));
    assertSameValue(false, Uuid::isValid('not-a-uuid'));
});

runTest('QrCode generates valid SVG for NIS', static function (): void {
    $svg = QrCode::toSvg('14460001');
    assertSameValue(true, str_starts_with($svg, '<svg '));
    assertSameValue(true, str_contains($svg, '</svg>'));
});

runTest('regionKey normalizes case, spaces, and the Kabupaten prefix', static function (): void {
    assertSameValue('sumenep/pragaan/sentol daya', Domain::regionKey('Kabupaten  SUMENEP', 'Pragaan', ' Sentol Daya '));
    assertSameValue('sumenep', Domain::regionKey('Sumenep', '', 'Sentol Daya'));
    assertSameValue('', Domain::regionKey(null));
});

runTest('Koorda uses manual choice, then the most detailed region', static function (): void {
    $student = [
        'regency' => 'Sumenep', 'district' => 'Pragaan', 'village' => 'Jaddung',
        'current_regency' => null, 'current_district' => null, 'current_village' => null,
    ];
    $map = ['sumenep' => 'kab', 'sumenep/pragaan/jaddung' => 'desa', 'pamekasan' => 'pmk'];
    $result = KoordaRoutes::resolve($student, $map, null);
    assertSameValue('desa', $result['koordaId']);
    assertSameValue(true, $result['isEstimate']);
    assertSameValue('manual', KoordaRoutes::resolve($student, $map, 'x')['source']);
    $moved = KoordaRoutes::resolve(['current_regency' => 'Pamekasan'] + $student, $map, null);
    assertSameValue('pmk', $moved['koordaId']);
    assertSameValue(false, $moved['isEstimate']);
    assertSameValue(null, KoordaRoutes::resolve($student, [], null)['koordaId']);
});

runTest('ChangeLog records only changed columns and keeps address columns together', static function (): void {
    $before = ['name' => 'A', 'father_name' => 'B', 'village' => 'X', 'regency' => 'R', 'updated_at' => '1'];
    assertSameValue(['name'], array_keys(ChangeLog::diff('students', $before, ['name' => 'C', 'updated_at' => '2'] + $before)));
    $address = array_keys(ChangeLog::diff('students', $before, ['village' => 'Y'] + $before));
    sort($address);
    assertSameValue(['regency', 'village'], $address);
    assertSameValue([], ChangeLog::diff('students', $before, $before));
});

runTest('VERSION is SemVer and listed in CHANGELOG.md', static function (): void {
    $version = App\App::version();
    assertSameValue(1, preg_match('/^\d+\.\d+\.\d+$/', $version));
    $changelog = (string) file_get_contents(dirname(__DIR__, 2) . '/CHANGELOG.md');
    assertSameValue(true, str_contains($changelog, "## [{$version}]"));
});

if (class_exists(ZipArchive::class)) {
    runTest('XlsxHelper writes and reads back workbook rows', static function (): void {
        $bytes = XlsxHelper::writeWorkbook('Template', [
            ['No. Induk', 'Nama *'],
            ['14460001', 'Ahmad Fauzi'],
        ]);
        $tmp = tempnam(sys_get_temp_dir(), 'test_xlsx_');
        file_put_contents($tmp, $bytes);
        try {
            $parsed = XlsxHelper::readFirstSheetRows($tmp, 'test.xlsx');
            assertSameValue(1, count($parsed['rows']));
            assertSameValue('14460001', $parsed['rows'][0]['No. Induk']);
            assertSameValue('Ahmad Fauzi', $parsed['rows'][0]['Nama *']);
        } finally {
            @unlink($tmp);
        }
    });
}

echo "\nTotal: {$passed} passed, {$failed} failed.\n";
exit($failed > 0 ? 1 : 0);
