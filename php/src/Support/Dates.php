<?php

namespace CodeNyra\PrecognitionPlus\Support;

use DateTimeInterface;
use Exception;
use Illuminate\Support\Facades\Date;

/**
 * Dates as Laravel's date comparisons read them, in the app's timezone.
 *
 * @internal
 */
final class Dates
{
    /** Like Validator::getDateTime(). */
    public static function parse(string $value): ?DateTimeInterface
    {
        try {
            return @Date::parse($value) ?: null;
        } catch (Exception) {
            return null;
        }
    }

    /**
     * The date when it's written as YYYY-MM-DD and is a real one. Laravel reads it and a value
     * written that way alike, so the browser can compare them as text. The two only part around a
     * day the clocks skip, like 2011-12-30 in Apia, where the browser can pass a date Laravel fails.
     */
    public static function literal(string $value): ?string
    {
        return preg_match('/^(\d{4})-(\d{2})-(\d{2})\z/', $value, $parts) && $parts[1] !== '0000'
            && checkdate((int) $parts[2], (int) $parts[3], (int) $parts[1]) ? $value : null;
    }
}
