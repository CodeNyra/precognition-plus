<?php

namespace CodeNyra\PrecognitionPlus\Schema;

use BackedEnum;
use Illuminate\Contracts\Validation\CompilableRules;
use Illuminate\Contracts\Validation\InvokableRule;
use Illuminate\Contracts\Validation\ParameterizedRule;
use Illuminate\Contracts\Validation\Rule as RuleContract;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Contracts\Validation\ValidatorAwareRule;
use Illuminate\Support\Arr;
use Illuminate\Validation\ConditionalRules;
use Illuminate\Validation\Rules\ArrayKeys;
use Illuminate\Validation\Rules\ArrayRule;
use Illuminate\Validation\Rules\Contains;
use Illuminate\Validation\Rules\Date;
use Illuminate\Validation\Rules\DoesntContain;
use Illuminate\Validation\Rules\Enum;
use Illuminate\Validation\Rules\ExcludeIf;
use Illuminate\Validation\Rules\ExcludeUnless;
use Illuminate\Validation\Rules\In;
use Illuminate\Validation\Rules\IpAddress;
use Illuminate\Validation\Rules\NotIn;
use Illuminate\Validation\Rules\NotRegex;
use Illuminate\Validation\Rules\Numeric;
use Illuminate\Validation\Rules\Regex;
use Illuminate\Validation\Rules\StringRule;
use Illuminate\Validation\ValidationRuleParser;
use ReflectionEnum;
use ReflectionProperty;
use Stringable;

/** @internal */
final class RuleReader
{
    /**
     * The rules as [name, parameters, rule], parsed the way Laravel does, plus whether any need the
     * server, whether any can make Laravel skip the rest, like exclude_if, Rule::when() or
     * Rule::forEach(), the rule objects and closures left to the server unread, and whether any
     * wraps rules that can't be read here, like Rule::when() or str('required_if:type,business').
     *
     * @param  list<string>  $classes  The rule classes the app lists in config, read by their class name.
     * @return array{list<array{string, list<mixed>, mixed}>, bool, bool, list<object>, bool}
     */
    public static function read(mixed $rules, array $classes = []): array
    {
        $read = [];
        $server = false;
        $skips = false;
        $unread = [];
        $wraps = false;

        foreach (self::explode($rules) as $rule) {
            $wraps = $wraps || $rule instanceof ConditionalRules || $rule instanceof CompilableRules || self::castsToAnyRule($rule);
            $skips = $skips || $wraps || $rule instanceof ExcludeIf || $rule instanceof ExcludeUnless;

            // Only Laravel's own Rules\Enum goes to the browser, and only for a backed enum.
            if (is_object($rule) && $rule::class === Enum::class && ($parameters = self::enum($rule)) !== null) {
                $read[] = ['Enum', $parameters, $rule];

                continue;
            }

            // A rule class the app lists is read by its class name. Its browser half reads other
            // fields with context.other(), but can't follow what a class does with the validator.
            if (is_object($rule) && in_array($rule::class, $classes, true) && ! $rule instanceof ValidatorAwareRule) {
                $read[] = [$rule::class, [], $rule];

                continue;
            }

            // ParameterizedRule objects, like Laravel 13's Rule::confirmed(), parse like strings.
            if (! is_string($rule) && ! is_array($rule) && ! $rule instanceof ParameterizedRule) {
                $server = true;

                if (is_object($rule)) {
                    $unread[] = $rule;
                }

                continue;
            }

            [$name, $parameters] = ValidationRuleParser::parse($rule);
            $skips = $skips || str_starts_with($name, 'Exclude');

            // Laravel has no string version of the enum rule.
            if ($name === 'Enum') {
                $server = true;
            } elseif ($name !== '') {
                $read[] = [$name, $parameters, $rule];
            }
        }

        return [$read, $server, $skips, $unread, $wraps];
    }

    private static function explode(mixed $rules): array
    {
        if (is_string($rules)) {
            return explode('|', $rules);
        }

        $exploded = [];

        foreach (Arr::wrap($rules) as $rule) {
            array_push($exploded, ...self::strings($rule));
        }

        return $exploded;
    }

    /** A rule object as the string rules it stands for. Rule::requiredIf() stays an object, since its string bakes in one request's answer. */
    private static function strings(mixed $rule): array
    {
        return match (true) {
            $rule instanceof ArrayRule, $rule instanceof Date, $rule instanceof Numeric, $rule instanceof StringRule => explode('|', (string) $rule),
            $rule instanceof In, $rule instanceof NotIn, $rule instanceof Regex, $rule instanceof NotRegex,
            $rule instanceof Contains, $rule instanceof DoesntContain, $rule instanceof ArrayKeys, $rule instanceof IpAddress => [(string) $rule],
            default => [$rule],
        };
    }

    /**
     * Whether Laravel casts the object to a string that could be any rule, like str('nullable') or
     * str('exclude_if:type,personal'). Laravel doesn't cast a rule class, a ParameterizedRule is
     * read by its name, and what Laravel's own rule objects stand for is known. An anonymous class
     * that extends one of them is named after it, and can cast to anything.
     */
    private static function castsToAnyRule(mixed $rule): bool
    {
        return $rule instanceof Stringable && ! $rule instanceof ValidationRule && ! $rule instanceof RuleContract
            && ! $rule instanceof InvokableRule && ! $rule instanceof ParameterizedRule
            && (! str_starts_with($rule::class, 'Illuminate\\Validation\\') || str_contains($rule::class, '@anonymous'));
    }

    /**
     * The backing type and the values the rule accepts after only() and except(), or null for a
     * pure enum or one with more than 1,000 cases.
     *
     * @return list<string>|null
     */
    private static function enum(Enum $rule): ?array
    {
        $type = (new ReflectionProperty($rule, 'type'))->getValue($rule);
        $backing = enum_exists($type) ? (new ReflectionEnum($type))->getBackingType()?->getName() : null;

        if ($backing === null || count($type::cases()) > 1000) {
            return null;
        }

        $accepted = array_filter($type::cases(), fn (BackedEnum $case) => $rule->passes('', $case->value));

        return [$backing, ...array_map(fn (BackedEnum $case) => (string) $case->value, $accepted)];
    }
}
