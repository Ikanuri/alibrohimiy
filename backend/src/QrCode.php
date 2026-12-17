<?php

declare(strict_types=1);

namespace App;

/**
 * Pure-PHP QR Code SVG generator (ISO/IEC 18004, Versions 1-4, Byte mode, ECC Level M).
 */
final class QrCode
{
    // Version specs for ECC Level M: [totalCodewords, ecCodewordsPerBlock, numBlocks, alignmentCoords]
    private const VERSION_SPECS = [
        1 => [26, 10, 1, []],
        2 => [44, 16, 1, [6, 18]],
        3 => [70, 26, 1, [6, 22]],
        4 => [100, 18, 2, [6, 26]],
    ];

    private static array $gfExp = [];
    private static array $gfLog = [];

    public static function toSvg(string $text, int $width = 240, int $margin = 2): string
    {
        $bytes = array_values(unpack('C*', $text) ?: []);
        $len = count($bytes);

        $version = null;
        foreach (self::VERSION_SPECS as $v => [$totalCw, $ecPerBlock, $blocks]) {
            $dataCapacityBytes = $totalCw - ($ecPerBlock * $blocks);
            // Byte mode overhead: 4-bit mode + 8-bit length + 4-bit terminator = 16 bits = 2 bytes
            if ($len + 2 <= $dataCapacityBytes) {
                $version = $v;
                break;
            }
        }
        if ($version === null) {
            throw new ApiError(400, 'Data QR code melebihi batas panjang yang didukung.');
        }

        $codewords = self::encodeData($bytes, $version);
        $modules = self::buildMatrix($version, $codewords);
        $size = count($modules);
        $totalSize = $size + $margin * 2;

        $pathParts = [];
        for ($y = 0; $y < $size; $y++) {
            for ($x = 0; $x < $size; $x++) {
                if ($modules[$y][$x] === 1) {
                    $px = $x + $margin;
                    $py = $y + $margin;
                    $pathParts[] = "M{$px},{$py}h1v1h-1z";
                }
            }
        }
        $pathData = implode('', $pathParts);

        return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' . $totalSize . ' ' . $totalSize
            . '" width="' . $width . '" height="' . $width . '" shape-rendering="crispEdges">'
            . '<rect width="100%" height="100%" fill="#ffffff"/>'
            . '<path d="' . $pathData . '" fill="#000000"/>'
            . '</svg>';
    }

    private static function initGf(): void
    {
        if (self::$gfExp !== []) {
            return;
        }
        $x = 1;
        for ($i = 0; $i < 255; $i++) {
            self::$gfExp[$i] = $x;
            self::$gfLog[$x] = $i;
            $x <<= 1;
            if (($x & 0x100) !== 0) {
                $x ^= 0x11d;
            }
        }
        for ($i = 255; $i < 512; $i++) {
            self::$gfExp[$i] = self::$gfExp[$i - 255];
        }
    }

    private static function gfMul(int $a, int $b): int
    {
        if ($a === 0 || $b === 0) {
            return 0;
        }
        return self::$gfExp[self::$gfLog[$a] + self::$gfLog[$b]];
    }

    private static function rsGeneratorPoly(int $degree): array
    {
        self::initGf();
        $poly = [1];
        for ($i = 0; $i < $degree; $i++) {
            $next = array_fill(0, count($poly) + 1, 0);
            $factor = self::$gfExp[$i];
            for ($j = 0; $j < count($poly); $j++) {
                $next[$j] ^= $poly[$j];
                $next[$j + 1] ^= self::gfMul($poly[$j], $factor);
            }
            $poly = $next;
        }
        return $poly;
    }

    private static function rsRemainder(array $data, int $ecLen): array
    {
        $gen = self::rsGeneratorPoly($ecLen);
        $buf = array_merge($data, array_fill(0, $ecLen, 0));
        $dataLen = count($data);
        for ($i = 0; $i < $dataLen; $i++) {
            $coef = $buf[$i];
            if ($coef !== 0) {
                for ($j = 0; $j <= $ecLen; $j++) {
                    $buf[$i + $j] ^= self::gfMul($gen[$j], $coef);
                }
            }
        }
        return array_slice($buf, $dataLen);
    }

    private static function encodeData(array $bytes, int $version): array
    {
        [$totalCw, $ecPerBlock, $numBlocks] = self::VERSION_SPECS[$version];
        $dataCwCount = $totalCw - ($ecPerBlock * $numBlocks);

        $bits = [];
        $pushBits = static function (int $val, int $count) use (&$bits): void {
            for ($i = $count - 1; $i >= 0; $i--) {
                $bits[] = ($val >> $i) & 1;
            }
        };

        // Mode indicator: Byte = 0100
        $pushBits(0b0100, 4);
        // Character count (8 bits for versions 1-9)
        $pushBits(count($bytes), 8);
        foreach ($bytes as $b) {
            $pushBits($b, 8);
        }

        // Terminator up to 4 bits
        $maxBits = $dataCwCount * 8;
        $termLen = min(4, $maxBits - count($bits));
        $pushBits(0, $termLen);

        // Pad to byte boundary
        while (count($bits) % 8 !== 0) {
            $bits[] = 0;
        }

        $dataCws = [];
        for ($i = 0; $i < count($bits); $i += 8) {
            $val = 0;
            for ($j = 0; $j < 8; $j++) {
                $val = ($val << 1) | $bits[$i + $j];
            }
            $dataCws[] = $val;
        }

        $padBytes = [0xec, 0x11];
        $padIdx = 0;
        while (count($dataCws) < $dataCwCount) {
            $dataCws[] = $padBytes[$padIdx % 2];
            $padIdx++;
        }

        // Split into blocks and compute ECC
        $shortBlockLen = intdiv($dataCwCount, $numBlocks);
        $longBlocks = $dataCwCount % $numBlocks;
        $dataBlocks = [];
        $ecBlocks = [];
        $offset = 0;
        for ($b = 0; $b < $numBlocks; $b++) {
            $len = $shortBlockLen + ($b >= ($numBlocks - $longBlocks) ? 1 : 0);
            $block = array_slice($dataCws, $offset, $len);
            $offset += $len;
            $dataBlocks[] = $block;
            $ecBlocks[] = self::rsRemainder($block, $ecPerBlock);
        }

        $result = [];
        $maxDataLen = $shortBlockLen + ($longBlocks > 0 ? 1 : 0);
        for ($i = 0; $i < $maxDataLen; $i++) {
            for ($b = 0; $b < $numBlocks; $b++) {
                if (isset($dataBlocks[$b][$i])) {
                    $result[] = $dataBlocks[$b][$i];
                }
            }
        }
        for ($i = 0; $i < $ecPerBlock; $i++) {
            for ($b = 0; $b < $numBlocks; $b++) {
                $result[] = $ecBlocks[$b][$i];
            }
        }

        return $result;
    }

    private static function buildMatrix(int $version, array $codewords): array
    {
        $size = 17 + $version * 4;
        $matrix = array_fill(0, $size, array_fill(0, $size, null));
        $isFunction = array_fill(0, $size, array_fill(0, $size, false));

        $setFunc = static function (int $x, int $y, int $val) use (&$matrix, &$isFunction, $size): void {
            if ($x >= 0 && $x < $size && $y >= 0 && $y < $size) {
                $matrix[$y][$x] = $val;
                $isFunction[$y][$x] = true;
            }
        };

        $drawFinder = static function (int $ox, int $oy) use ($setFunc): void {
            for ($dy = -1; $dy <= 7; $dy++) {
                for ($dx = -1; $dx <= 7; $dx++) {
                    if ($dx === -1 || $dx === 7 || $dy === -1 || $dy === 7) {
                        $setFunc($ox + $dx, $oy + $dy, 0);
                    } elseif ($dx === 0 || $dx === 6 || $dy === 0 || $dy === 6 || ($dx >= 2 && $dx <= 4 && $dy >= 2 && $dy <= 4)) {
                        $setFunc($ox + $dx, $oy + $dy, 1);
                    } else {
                        $setFunc($ox + $dx, $oy + $dy, 0);
                    }
                }
            }
        };

        $drawFinder(0, 0);
        $drawFinder($size - 7, 0);
        $drawFinder(0, $size - 7);

        // Timing patterns
        for ($i = 8; $i < $size - 8; $i++) {
            $val = ($i % 2 === 0) ? 1 : 0;
            $setFunc($i, 6, $val);
            $setFunc(6, $i, $val);
        }

        // Alignment patterns
        $align = self::VERSION_SPECS[$version][3];
        foreach ($align as $ay) {
            foreach ($align as $ax) {
                if (($ax === 6 && $ay === 6) || ($ax === 6 && $ay === $size - 7) || ($ax === $size - 7 && $ay === 6)) {
                    continue;
                }
                for ($dy = -2; $dy <= 2; $dy++) {
                    for ($dx = -2; $dx <= 2; $dx++) {
                        $dist = max(abs($dx), abs($dy));
                        $setFunc($ax + $dx, $ay + $dy, ($dist === 2 || $dist === 0) ? 1 : 0);
                    }
                }
            }
        }

        // Dark module
        $setFunc(8, 4 * $version + 9, 1);

        // Reserve format info cells
        for ($i = 0; $i < 9; $i++) {
            if ($i !== 6) {
                $setFunc(8, $i, 0);
                $setFunc($i, 8, 0);
            }
        }
        for ($i = 0; $i < 8; $i++) {
            $setFunc($size - 1 - $i, 8, 0);
            if ($i < 7) {
                $setFunc(8, $size - 1 - $i, 0);
            }
        }

        // Place codewords
        $allBits = [];
        foreach ($codewords as $cw) {
            for ($b = 7; $b >= 0; $b--) {
                $allBits[] = ($cw >> $b) & 1;
            }
        }

        $bitIdx = 0;
        $up = true;
        for ($right = $size - 1; $right >= 1; $right -= 2) {
            if ($right === 6) {
                $right = 5;
            }
            for ($step = 0; $step < $size; $step++) {
                $y = $up ? ($size - 1 - $step) : $step;
                for ($dx = 0; $dx < 2; $dx++) {
                    $x = $right - $dx;
                    if (!$isFunction[$y][$x]) {
                        $matrix[$y][$x] = $bitIdx < count($allBits) ? $allBits[$bitIdx++] : 0;
                    }
                }
            }
            $up = !$up;
        }

        // Evaluate all 8 mask patterns and pick lowest penalty
        $bestMask = 0;
        $bestScore = PHP_INT_MAX;
        $bestMatrix = $matrix;

        for ($mask = 0; $mask < 8; $mask++) {
            $cand = self::applyMaskAndFormat($matrix, $isFunction, $size, $mask);
            $score = self::penaltyScore($cand, $size);
            if ($score < $bestScore) {
                $bestScore = $score;
                $bestMask = $mask;
                $bestMatrix = $cand;
            }
        }

        return $bestMatrix;
    }

    private static function applyMaskAndFormat(array $matrix, array $isFunction, int $size, int $mask): array
    {
        for ($y = 0; $y < $size; $y++) {
            for ($x = 0; $x < $size; $x++) {
                if ($isFunction[$y][$x]) {
                    continue;
                }
                $invert = match ($mask) {
                    0 => (($x + $y) % 2) === 0,
                    1 => ($y % 2) === 0,
                    2 => ($x % 3) === 0,
                    3 => (($x + $y) % 3) === 0,
                    4 => ((intdiv($y, 2) + intdiv($x, 3)) % 2) === 0,
                    5 => (($x * $y) % 2 + ($x * $y) % 3) === 0,
                    6 => ((($x * $y) % 2 + ($x * $y) % 3) % 2) === 0,
                    7 => (((($x + $y) % 2) + (($x * $y) % 3)) % 2) === 0,
                    default => false,
                };
                if ($invert) {
                    $matrix[$y][$x] ^= 1;
                }
            }
        }

        // ECC Level M = 00
        $data = (0b00 << 3) | $mask;
        $rem = $data << 10;
        for ($i = 14; $i >= 10; $i--) {
            if (($rem >> $i) & 1) {
                $rem ^= 0x537 << ($i - 10);
            }
        }
        $formatBits = (($data << 10) | $rem) ^ 0x5412;

        // Place format bits
        for ($i = 0; $i < 6; $i++) {
            $bit = ($formatBits >> $i) & 1;
            $matrix[8][$i] = $bit;
            $matrix[$size - 1 - $i][8] = $bit;
        }
        $matrix[8][7] = ($formatBits >> 6) & 1;
        $matrix[$size - 7][8] = ($formatBits >> 6) & 1;
        $matrix[8][8] = ($formatBits >> 7) & 1;
        $matrix[8][$size - 8] = ($formatBits >> 7) & 1;
        $matrix[7][8] = ($formatBits >> 8) & 1;
        $matrix[8][$size - 7] = ($formatBits >> 8) & 1;
        for ($i = 9; $i < 15; $i++) {
            $bit = ($formatBits >> $i) & 1;
            $matrix[14 - $i][8] = $bit;
            $matrix[8][$size - 15 + $i] = $bit;
        }

        return $matrix;
    }

    private static function penaltyScore(array $m, int $size): int
    {
        $penalty = 0;

        // Rule 1: 5+ consecutive modules in row/col
        for ($y = 0; $y < $size; $y++) {
            $run = 1;
            for ($x = 1; $x < $size; $x++) {
                if ($m[$y][$x] === $m[$y][$x - 1]) {
                    $run++;
                    if ($run === 5) {
                        $penalty += 3;
                    } elseif ($run > 5) {
                        $penalty += 1;
                    }
                } else {
                    $run = 1;
                }
            }
        }
        for ($x = 0; $x < $size; $x++) {
            $run = 1;
            for ($y = 1; $y < $size; $y++) {
                if ($m[$y][$x] === $m[$y - 1][$x]) {
                    $run++;
                    if ($run === 5) {
                        $penalty += 3;
                    } elseif ($run > 5) {
                        $penalty += 1;
                    }
                } else {
                    $run = 1;
                }
            }
        }

        // Rule 2: 2x2 blocks
        for ($y = 0; $y < $size - 1; $y++) {
            for ($x = 0; $x < $size - 1; $x++) {
                $c = $m[$y][$x];
                if ($c === $m[$y][$x + 1] && $c === $m[$y + 1][$x] && $c === $m[$y + 1][$x + 1]) {
                    $penalty += 3;
                }
            }
        }

        // Rule 3: Finder-like patterns 1011101 preceded or followed by 4 zeros
        $p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
        $p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
        for ($y = 0; $y < $size; $y++) {
            for ($x = 0; $x <= $size - 11; $x++) {
                $m1 = true;
                $m2 = true;
                for ($k = 0; $k < 11; $k++) {
                    if ($m[$y][$x + $k] !== $p1[$k]) {
                        $m1 = false;
                    }
                    if ($m[$y][$x + $k] !== $p2[$k]) {
                        $m2 = false;
                    }
                }
                if ($m1 || $m2) {
                    $penalty += 40;
                }
            }
        }
        for ($x = 0; $x < $size; $x++) {
            for ($y = 0; $y <= $size - 11; $y++) {
                $m1 = true;
                $m2 = true;
                for ($k = 0; $k < 11; $k++) {
                    if ($m[$y + $k][$x] !== $p1[$k]) {
                        $m1 = false;
                    }
                    if ($m[$y + $k][$x] !== $p2[$k]) {
                        $m2 = false;
                    }
                }
                if ($m1 || $m2) {
                    $penalty += 40;
                }
            }
        }

        // Rule 4: Dark ratio
        $dark = 0;
        for ($y = 0; $y < $size; $y++) {
            for ($x = 0; $x < $size; $x++) {
                if ($m[$y][$x] === 1) {
                    $dark++;
                }
            }
        }
        $total = $size * $size;
        $percent = ($dark * 100) / $total;
        $prevMultiple = (int) (floor($percent / 5) * 5);
        $nextMultiple = $prevMultiple + 5;
        $penalty += (int) (min(abs($prevMultiple - 50), abs($nextMultiple - 50)) / 5) * 10;

        return $penalty;
    }
}
