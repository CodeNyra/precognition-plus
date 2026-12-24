<?php

namespace CodeNyra\PrecognitionPlus;

use Illuminate\Support\Str;
use InvalidArgumentException;

/**
 * The rules the browser can check, kept in sync with js/src/browser_rules.ts. An app can add its own in
 * config, and anything else stays on the server.
 *
 * @internal
 */
final class BrowserRules
{
    /** Keyed by the names Laravel's ValidationRuleParser gives them. BrowserRule itself sends a rule as it is. */
    private const RULES = [
        'Accepted' => BrowserRule::class,
        'After' => Rules\DateComparison::class,
        'AfterOrEqual' => Rules\DateComparison::class,
        'Alpha' => BrowserRule::class,
        'AlphaDash' => BrowserRule::class,
        'AlphaNum' => BrowserRule::class,
        'Before' => Rules\DateComparison::class,
        'BeforeOrEqual' => Rules\DateComparison::class,
        'Between' => Rules\Between::class,
        'Boolean' => Rules\Boolean::class,
        'Confirmed' => Rules\Confirmed::class,
        'Date' => Rules\DateRule::class,
        'DateEquals' => Rules\DateComparison::class,
        'DateFormat' => Rules\DateFormat::class,
        'Decimal' => Rules\Digits::class,
        'Declined' => BrowserRule::class,
        'Digits' => Rules\Digits::class,
        'DigitsBetween' => Rules\DigitsBetween::class,
        'DoesntEndWith' => BrowserRule::class,
        'DoesntStartWith' => BrowserRule::class,
        'Email' => Rules\Email::class,
        'EndsWith' => BrowserRule::class,
        'Enum' => BrowserRule::class,
        'In' => Rules\In::class,
        'Integer' => Rules\WithoutParameters::class,
        'Lowercase' => BrowserRule::class,
        'Max' => Rules\Size::class,
        'MaxDigits' => Rules\Digits::class,
        'Min' => Rules\Size::class,
        'MinDigits' => Rules\Digits::class,
        'NotIn' => Rules\In::class,
        'NotRegex' => Rules\Regex::class,
        'Numeric' => Rules\WithoutParameters::class,
        'Regex' => Rules\Regex::class,
        'Required' => Rules\WithoutParameters::class,
        'Size' => Rules\Size::class,
        'StartsWith' => BrowserRule::class,
        'String' => Rules\WithoutParameters::class,
        'Ulid' => BrowserRule::class,
        'Uppercase' => BrowserRule::class,
        'Uuid' => Rules\WithoutParameters::class,
    ];

    public static function named(string $name): ?BrowserRule
    {
        $class = self::RULES[$name] ?? null;

        return $class === null ? null : new $class;
    }

    /**
     * The browser rule for a rule as RuleReader reads it. The app's own list comes first, by class
     * for a rule class and by snake_case name otherwise, and null there keeps a built-in rule on
     * the server.
     *
     * @param  array<string, class-string<BrowserRule>|null>  $app
     */
    public static function find(string $name, mixed $rule, array $app): ?BrowserRule
    {
        $class = is_object($rule) && $rule::class === $name;
        $key = $class ? $name : Str::snake($name);

        if (! array_key_exists($key, $app)) {
            return $class ? null : self::named($name);
        }

        $browser = $app[$key];

        if ($browser === null) {
            return null;
        }

        if (! is_string($browser) || ! is_a($browser, BrowserRule::class, true)) {
            throw new InvalidArgumentException("precognition-plus.rules.{$key} has to be a BrowserRule class or null.");
        }

        return $class ? new $browser($rule) : new $browser;
    }
}
