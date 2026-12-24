<?php

namespace CodeNyra\PrecognitionPlus\Rules;

use CodeNyra\PrecognitionPlus\BrowserRule;
use CodeNyra\PrecognitionPlus\Schema\Field;
use CodeNyra\PrecognitionPlus\Support\Numbers;

/**
 * digits, max_digits, min_digits and decimal.
 *
 * @internal
 */
final class Digits extends BrowserRule
{
    public function parameters(array $parameters, Field $field): ?array
    {
        return Numbers::whole($parameters, 1) ? $parameters : null;
    }
}
