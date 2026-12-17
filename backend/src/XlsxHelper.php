<?php

declare(strict_types=1);

namespace App;

use ZipArchive;

/**
 * Pure-PHP .xlsx reader/writer using ZipArchive + SimpleXML.
 * Falls back to PhpSpreadsheet if installed via Composer (useful for legacy .xls files).
 */
final class XlsxHelper
{
    private const IMPORT_MAX_COLUMNS = 23;
    private const IMPORT_MAX_ROWS = 2001; // header + 2,000 data rows

    public static function writeWorkbook(string $sheetName, array $rows, int $colWidth = 22): string
    {
        if (!class_exists(ZipArchive::class)) {
            throw new ApiError(500, 'Ekstensi PHP zip (ZipArchive) wajib aktif untuk membuat file Excel.');
        }

        $tmpFile = tempnam(sys_get_temp_dir(), 'ppai_xlsx_');
        if ($tmpFile === false) {
            throw new ApiError(500, 'Gagal membuat file sementara Excel.');
        }

        try {
            $zip = new ZipArchive();
            if ($zip->open($tmpFile, ZipArchive::OVERWRITE | ZipArchive::CREATE) !== true) {
                throw new ApiError(500, 'Gagal membuka arsip Excel.');
            }

            $colCount = count($rows[0] ?? []);
            $safeSheetName = self::xmlEscape(mb_substr($sheetName, 0, 31, 'UTF-8'));

            $zip->addFromString('[Content_Types].xml', self::contentTypesXml());
            $zip->addFromString('_rels/.rels', self::rootRelsXml());
            $zip->addFromString('xl/workbook.xml', self::workbookXml($safeSheetName));
            $zip->addFromString('xl/_rels/workbook.xml.rels', self::workbookRelsXml());
            $zip->addFromString('xl/styles.xml', self::stylesXml());
            $zip->addFromString('xl/worksheets/sheet1.xml', self::worksheetXml($rows, $colCount, $colWidth));
            $zip->close();

            $bytes = file_get_contents($tmpFile);
            if ($bytes === false) {
                throw new ApiError(500, 'Gagal membaca hasil file Excel.');
            }
            return $bytes;
        } finally {
            @unlink($tmpFile);
        }
    }

    /**
     * @return array{rows: array<int, array<string, mixed>>, date1904: bool}
     */
    public static function readFirstSheetRows(string $filePath, string $originalName = ''): array
    {
        if (class_exists(\PhpOffice\PhpSpreadsheet\IOFactory::class)) {
            try {
                $spreadsheet = \PhpOffice\PhpSpreadsheet\IOFactory::load($filePath);
                $sheet = $spreadsheet->getSheet(0);
                $rawRows = $sheet->toArray('', false, false, false);
                $date1904 = \PhpOffice\PhpSpreadsheet\Shared\Date::getExcelCalendar()
                    === \PhpOffice\PhpSpreadsheet\Shared\Date::CALENDAR_MAC_1904;
                return [
                    'rows' => self::rawRowsToAssoc($rawRows),
                    'date1904' => $date1904,
                ];
            } catch (\Throwable) {
                throw new ApiError(400, 'File tidak dapat dibaca. Pastikan format file adalah .xlsx atau .xls.');
            }
        }

        if (!class_exists(ZipArchive::class)) {
            throw new ApiError(500, 'Ekstensi PHP zip (ZipArchive) wajib aktif untuk membaca file Excel.');
        }

        $zip = new ZipArchive();
        if ($zip->open($filePath) !== true) {
            $ext = strtolower(pathinfo($originalName, PATHINFO_EXTENSION));
            if ($ext === 'xls') {
                throw new ApiError(400, 'Format .xls lama memerlukan PhpSpreadsheet, atau simpan ulang sebagai .xlsx terlebih dahulu.');
            }
            throw new ApiError(400, 'File tidak dapat dibaca. Pastikan format file adalah .xlsx.');
        }

        try {
            $workbookXml = $zip->getFromName('xl/workbook.xml');
            if ($workbookXml === false) {
                throw new ApiError(400, 'File tidak dapat dibaca. Pastikan format file adalah .xlsx.');
            }

            $wb = @simplexml_load_string($workbookXml);
            if ($wb === false) {
                throw new ApiError(400, 'File Excel tidak valid.');
            }

            $date1904 = false;
            if (isset($wb->workbookPr)) {
                $attr = (string) ($wb->workbookPr['date1904'] ?? '0');
                $date1904 = ($attr === '1' || strtolower($attr) === 'true');
            }

            $firstSheetPath = 'xl/worksheets/sheet1.xml';
            if (isset($wb->sheets->sheet[0])) {
                $attrs = $wb->sheets->sheet[0]->attributes('http://schemas.openxmlformats.org/officeDocument/2006/relationships');
                $rId = (string) ($attrs['id'] ?? '');
                $relsXml = $zip->getFromName('xl/_rels/workbook.xml.rels');
                if ($rId !== '' && $relsXml !== false) {
                    $rels = @simplexml_load_string($relsXml);
                    if ($rels !== false) {
                        foreach ($rels->Relationship as $rel) {
                            if ((string) $rel['Id'] === $rId) {
                                $target = ltrim((string) $rel['Target'], '/');
                                if (!str_starts_with($target, 'xl/')) {
                                    $target = 'xl/' . $target;
                                }
                                $firstSheetPath = $target;
                                break;
                            }
                        }
                    }
                }
            }

            $sharedStrings = [];
            $ssXml = $zip->getFromName('xl/sharedStrings.xml');
            if ($ssXml !== false) {
                $ss = @simplexml_load_string($ssXml);
                if ($ss !== false) {
                    foreach ($ss->si as $si) {
                        if (isset($si->t)) {
                            $sharedStrings[] = (string) $si->t;
                        } elseif (isset($si->r)) {
                            $buf = '';
                            foreach ($si->r as $run) {
                                $buf .= (string) ($run->t ?? '');
                            }
                            $sharedStrings[] = $buf;
                        } else {
                            $sharedStrings[] = '';
                        }
                    }
                }
            }

            $sheetXml = $zip->getFromName($firstSheetPath);
            if ($sheetXml === false) {
                throw new ApiError(400, 'Sheet pertama tidak ditemukan dalam file Excel.');
            }
            $ws = @simplexml_load_string($sheetXml);
            if ($ws === false || !isset($ws->sheetData)) {
                throw new ApiError(400, 'Isi sheet pertama tidak dapat dibaca.');
            }

            $rawRows = [];
            foreach ($ws->sheetData->row as $rowNode) {
                $rowIndexAttr = (int) ($rowNode['r'] ?? 0);
                if ($rowIndexAttr > self::IMPORT_MAX_ROWS) {
                    continue;
                }
                $rowCells = [];
                $fallbackCol = 0;

                foreach ($rowNode->c as $cell) {
                    $ref = (string) ($cell['r'] ?? '');
                    if ($ref !== '' && preg_match('/^([A-Z]+)\d+$/i', $ref, $m)) {
                        $colIdx = self::colLettersToIndex(strtoupper($m[1]));
                    } else {
                        $colIdx = $fallbackCol;
                    }
                    $fallbackCol = $colIdx + 1;

                    // Excel may mark a cell far to the right (e.g. XFD) even
                    // though the import template only has 23 supported fields.
                    // Never build a dense array up to that untrusted column.
                    if ($colIdx >= self::IMPORT_MAX_COLUMNS) {
                        continue;
                    }

                    $type = (string) ($cell['t'] ?? '');
                    $val = '';
                    if ($type === 's') {
                        $idx = (int) ($cell->v ?? -1);
                        $val = $sharedStrings[$idx] ?? '';
                    } elseif ($type === 'inlineStr') {
                        if (isset($cell->is->t)) {
                            $val = (string) $cell->is->t;
                        } elseif (isset($cell->is->r)) {
                            $buf = '';
                            foreach ($cell->is->r as $run) {
                                $buf .= (string) ($run->t ?? '');
                            }
                            $val = $buf;
                        }
                    } elseif ($type === 'str' || $type === 'e') {
                        $val = (string) ($cell->v ?? '');
                    } elseif ($type === 'b') {
                        $val = ((string) ($cell->v ?? '0')) === '1' ? 'true' : 'false';
                    } else {
                        $raw = isset($cell->v) ? (string) $cell->v : '';
                        if ($raw !== '' && is_numeric($raw)) {
                            $val = str_contains($raw, '.') ? (float) $raw : (int) $raw;
                        } else {
                            $val = $raw;
                        }
                    }
                    $rowCells[$colIdx] = $val;
                }

                if ($rowCells !== []) {
                    $dense = array_fill(0, self::IMPORT_MAX_COLUMNS, '');
                    foreach ($rowCells as $colIdx => $value) {
                        $dense[$colIdx] = $value;
                    }
                    $targetIdx = $rowIndexAttr > 0 ? $rowIndexAttr - 1 : count($rawRows);
                    $rawRows[$targetIdx] = $dense;
                }
            }

            if ($rawRows === []) {
                return ['rows' => [], 'date1904' => $date1904];
            }
            ksort($rawRows);
            return [
                'rows' => self::rawRowsToAssoc(array_values($rawRows)),
                'date1904' => $date1904,
            ];
        } finally {
            $zip->close();
        }
    }

    private static function rawRowsToAssoc(array $rawRows): array
    {
        if ($rawRows === []) {
            return [];
        }
        $headers = array_map(static fn ($h): string => trim((string) ($h ?? '')), $rawRows[0]);
        $assoc = [];
        for ($i = 1; $i < count($rawRows); $i++) {
            $row = $rawRows[$i];
            $item = [];
            $hasAnyValue = false;
            foreach ($headers as $colIdx => $headerName) {
                if ($headerName === '') {
                    continue;
                }
                $val = $row[$colIdx] ?? '';
                if ($val !== '' && $val !== null) {
                    $hasAnyValue = true;
                }
                $item[$headerName] = $val ?? '';
            }
            if ($hasAnyValue) {
                $assoc[] = $item;
            }
        }
        return $assoc;
    }

    private static function colLettersToIndex(string $letters): int
    {
        $idx = 0;
        $len = strlen($letters);
        for ($i = 0; $i < $len; $i++) {
            $idx = $idx * 26 + (ord($letters[$i]) - ord('A') + 1);
        }
        return $idx - 1;
    }

    private static function indexToColLetters(int $index): string
    {
        $letters = '';
        $n = $index + 1;
        while ($n > 0) {
            $rem = ($n - 1) % 26;
            $letters = chr(ord('A') + $rem) . $letters;
            $n = intdiv($n - 1, 26);
        }
        return $letters;
    }

    private static function xmlEscape(string $value): string
    {
        // Strip invalid XML 1.0 control characters
        $clean = preg_replace('/[^\x{0009}\x{000A}\x{000D}\x{0020}-\x{D7FF}\x{E000}-\x{FFFD}]+/u', '', $value) ?? '';
        return htmlspecialchars($clean, ENT_XML1 | ENT_QUOTES, 'UTF-8');
    }

    private static function contentTypesXml(): string
    {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            . '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            . '<Default Extension="xml" ContentType="application/xml"/>'
            . '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            . '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            . '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
            . '</Types>';
    }

    private static function rootRelsXml(): string
    {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            . '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            . '</Relationships>';
    }

    private static function workbookXml(string $sheetName): string
    {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            . '<sheets><sheet name="' . $sheetName . '" sheetId="1" r:id="rId1"/></sheets>'
            . '</workbook>';
    }

    private static function workbookRelsXml(): string
    {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            . '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
            . '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
            . '</Relationships>';
    }

    private static function stylesXml(): string
    {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            . '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>'
            . '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
            . '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
            . '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
            . '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>'
            . '</styleSheet>';
    }

    private static function worksheetXml(array $rows, int $colCount, int $colWidth): string
    {
        $colsXml = '';
        if ($colCount > 0) {
            $colsXml = '<cols><col min="1" max="' . $colCount . '" width="' . $colWidth . '" customWidth="1"/></cols>';
        }

        $sheetData = '<sheetData>';
        foreach ($rows as $rowIdx => $row) {
            $rNum = $rowIdx + 1;
            $sheetData .= '<row r="' . $rNum . '">';
            foreach (array_values($row) as $colIdx => $cellValue) {
                $ref = self::indexToColLetters($colIdx) . $rNum;
                $text = self::xmlEscape((string) ($cellValue ?? ''));
                $preserve = (str_starts_with($text, ' ') || str_ends_with($text, ' ')) ? ' xml:space="preserve"' : '';
                $sheetData .= '<c r="' . $ref . '" t="inlineStr"><is><t' . $preserve . '>' . $text . '</t></is></c>';
            }
            $sheetData .= '</row>';
        }
        $sheetData .= '</sheetData>';

        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            . $colsXml
            . $sheetData
            . '</worksheet>';
    }
}
