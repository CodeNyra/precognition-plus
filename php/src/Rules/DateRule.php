<?php

namespace CodeNyra\PrecognitionPlus\Rules;

use CodeNyra\PrecognitionPlus\BrowserRule;
use CodeNyra\PrecognitionPlus\Schema\Field;

/**
 * Plain date, checked in the browser for YYYY-MM-DD only.
 *
 * @internal
 */
final class DateRule extends BrowserRule
{
    public function parameters(array $parameters, Field $field): ?array
    {
        return [];
    }
}
