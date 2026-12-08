<?php

namespace CodeNyra\PrecognitionPlus\Rules;

use CodeNyra\PrecognitionPlus\BrowserRule;
use CodeNyra\PrecognitionPlus\Schema\Field;

/**
 * Plain boolean, and boolean:strict, which only allows true and false.
 *
 * @internal
 */
final class Boolean extends BrowserRule
{
    public function parameters(array $parameters, Field $field): ?array
    {
        return in_array($parameters, [[], ['strict']], true) ? $parameters : null;
    }
}
