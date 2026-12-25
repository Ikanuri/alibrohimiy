<?php

declare(strict_types=1);

namespace App;

final class ApiError extends \RuntimeException
{
    public int $status;

    /** @var array<string, mixed> data tambahan yang ikut dikirim di samping pesan galat */
    public array $details;

    public function __construct(int $status, string $message, array $details = [])
    {
        parent::__construct($message);
        $this->status = $status;
        $this->details = $details;
    }
}
