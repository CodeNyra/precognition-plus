<?php

namespace CodeNyra\PrecognitionPlus;

use Attribute;
use Illuminate\Support\Arr;

/**
 * Lets the browser reuse the server's answer for the named fields, and the fields nested under
 * them, while their values don't change, even though their rules run the app's own code. A *
 * matches any key.
 */
#[Attribute(Attribute::TARGET_CLASS | Attribute::IS_REPEATABLE)]
final class BrowserCache
{
    /** @var list<string> */
    public readonly array $fields;

    /** @param  list<string>|string  ...$fields */
    public function __construct(array|string ...$fields)
    {
        $this->fields = Arr::flatten($fields);
    }
}
