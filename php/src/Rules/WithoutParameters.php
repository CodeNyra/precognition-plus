<?php

namespace CodeNyra\PrecognitionPlus\Rules;

use CodeNyra\PrecognitionPlus\BrowserRule;
use CodeNyra\PrecognitionPlus\Schema\Field;

/**
 * Rules the browser only checks when they're written plain. With a parameter, like integer:strict,
 * which needs an actual int, or uuid:4, they stay on the server.
 *
 * @internal
 */
final class WithoutParameters extends BrowserRule
{
    public function parameters(array $parameters, Field $field): ?array
    {
        return $parameters === [] ? [] : null;
    }
}
