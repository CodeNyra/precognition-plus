<?php

namespace CodeNyra\PrecognitionPlus\Schema;

/** What a rule may look at besides its own parameters. */
final readonly class Field
{
    /**
     * @param  string  $attribute  The field's name in dot notation, like address.city.
     * @param  'string'|'numeric'|'array'|'file'  $type  What size rules like max measure.
     * @param  string|null  $dateFormat  The field's first date_format, which date comparisons read the value with.
     */
    public function __construct(
        public string $attribute,
        public string $type,
        public ?string $dateFormat = null,
    ) {}
}
