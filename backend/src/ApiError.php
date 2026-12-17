<?php

declare(strict_types=1);

namespace App;

final class ApiError extends \RuntimeException
{
    public int $status;

    public function __construct(int $status, string $message)
    {
        parent::__construct($message);
        $this->status = $status;
    }
}
