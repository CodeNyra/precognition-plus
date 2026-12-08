<?php

namespace CodeNyra\PrecognitionPlus\Rules;

use CodeNyra\PrecognitionPlus\BrowserRule;
use CodeNyra\PrecognitionPlus\Schema\Field;

/**
 * date_format when one of its formats is Y-m-d.
 *
 * @internal
 */
final class DateFormat extends BrowserRule
{
    public function parameters(array $parameters, Field $field): ?array
    {
        return in_array('Y-m-d', $parameters, true) ? ['Y-m-d'] : null;
    }
}
