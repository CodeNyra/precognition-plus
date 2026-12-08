<?php

namespace CodeNyra\PrecognitionPlus\Rules;

use CodeNyra\PrecognitionPlus\BrowserRule;
use CodeNyra\PrecognitionPlus\Schema\Field;
use CodeNyra\PrecognitionPlus\Support\Dates;

/**
 * Date comparisons against a date written as YYYY-MM-DD.
 *
 * @internal
 */
final class DateComparison extends BrowserRule
{
    public function parameters(array $parameters, Field $field): ?array
    {
        // Laravel reads the value with any other date_format.
        if (! isset($parameters[0]) || ! in_array($field->dateFormat, [null, 'Y-m-d'], true)) {
            return null;
        }

        $date = Dates::literal((string) $parameters[0]);

        return $date === null ? null : [$date];
    }
}
