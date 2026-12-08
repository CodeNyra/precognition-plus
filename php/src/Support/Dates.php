<?php

namespace CodeNyra\PrecognitionPlus\Support;

use DateTime;
use DateTimeImmutable;
use DateTimeInterface;
use DateTimeZone;
use Exception;
use Illuminate\Support\Facades\Date;

/**
 * Dates as Laravel's date comparisons read them, in the app's timezone.
 *
 * @internal
 */
final class Dates
{
    /** Leaves time for the response to arrive before midnight. */
    private const MARGIN = 60;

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
     * written that way alike, in whatever zone it reads dates, so the browser can compare them as
     * text. Text like "today" moves on at a midnight the rules may not expire by, so it doesn't count.
     */
    public static function literal(string $value): ?string
    {
        if (! preg_match('/^(\d{4})-(\d{2})-(\d{2})\z/', $value, $parts) || $parts[1] === '0000'
            || ! checkdate((int) $parts[2], (int) $parts[3], (int) $parts[1])) {
            return null;
        }

        // A day the clocks skip, like 2011-12-30 in Apia, starts when the next one does, so Laravel
        // takes the two for the same date. It reads them with the date factory, or with PHP's own
        // DateTime under a date_format.
        $day = new DateTimeImmutable($value, new DateTimeZone('UTC'));
        $days = [$day->modify('-1 day')->format('Y-m-d'), $value, $day->modify('+1 day')->format('Y-m-d')];

        foreach ([self::parse(...), fn (string $date) => DateTime::createFromFormat('!Y-m-d', $date) ?: null] as $read) {
            [$before, $date, $after] = array_map(fn (string $date) => $read($date)?->getTimestamp(), $days);

            if ($before === null || $date === null || $after === null || $before >= $date || $date >= $after) {
                return null;
            }
        }

        return $value;
    }

    /**
     * Seconds until a minute before midnight in the app's timezone, or 0 when the clocks change
     * around that midnight in a way PHP gets late. In Havana the hour from midnight comes twice
     * in autumn and PHP picks the second, and in Nuuk the last hour of a day in spring is missing.
     */
    public static function secondsLeft(): int
    {
        // An app's date factory can give dates that aren't Carbon's.
        $now = DateTimeImmutable::createFromInterface(Date::now());
        $left = [];

        // A date factory that's a closure hands over a date in a zone of its own, but Laravel has
        // read the rule's date in the zone PHP works in by then, so both midnights count.
        foreach ([$now, $now->setTimezone((new DateTimeImmutable)->getTimezone())] as $local) {
            $midnight = $local->modify('+1 day')->setTime(0, 0)->getTimestamp();

            // A date class built from the clock's text can't tell the two passes of an hour that
            // comes twice apart, so the time until the clocks have gone back isn't counted on.
            $left[] = $local->setTimestamp($midnight - 1)->format('Y-m-d') === $local->format('Y-m-d')
                && $local->setTimestamp($local->getTimestamp() + 7200)->getOffset() >= $local->getOffset()
                ? $midnight - $local->getTimestamp() - self::MARGIN
                : 0;
        }

        return min($left);
    }
}
