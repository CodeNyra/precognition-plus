<?php

namespace CodeNyra\PrecognitionPlus\Rules;

use CodeNyra\PrecognitionPlus\BrowserRule;
use CodeNyra\PrecognitionPlus\Schema\Field;
use CodeNyra\PrecognitionPlus\Support\Numbers;

/**
 * size, max and min.
 *
 * @internal
 */
final class Size extends BrowserRule
{
    public function parameters(array $parameters, Field $field): ?array
    {
        return Numbers::size($parameters, 1, $field) ? $parameters : null;
    }
}
