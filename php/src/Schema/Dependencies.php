<?php

namespace CodeNyra\PrecognitionPlus\Schema;

use CodeNyra\PrecognitionPlus\Support\Dates;
use Illuminate\Support\Str;

/** @internal */
final class Dependencies
{
    private const FIRST_PARAMETER_IS_A_FIELD = [
        'Same', 'Gt', 'Gte', 'Lt', 'Lte', 'InArray', 'AcceptedIf', 'DeclinedIf',
        'RequiredIf', 'RequiredIfAccepted', 'RequiredIfDeclined', 'RequiredUnless',
        'ExcludeIf', 'ExcludeUnless', 'ExcludeWith',
        'PresentIf', 'PresentUnless', 'MissingIf', 'MissingUnless',
        'ProhibitedIf', 'ProhibitedIfAccepted', 'ProhibitedIfDeclined', 'ProhibitedUnless',
    ];

    private const EVERY_PARAMETER_IS_A_FIELD = [
        'RequiredWith', 'RequiredWithAll', 'RequiredWithout', 'RequiredWithoutAll',
        'PresentWith', 'PresentWithAll', 'MissingWith', 'MissingWithAll', 'Prohibits',
        'Different', 'ExcludeWithout',
    ];

    public const DATE_COMPARISONS = ['After', 'AfterOrEqual', 'Before', 'BeforeOrEqual', 'DateEquals'];

    /**
     * The other fields a rule reads, which make the browser ask the server every time. A path like
     * items.*.sku is cut to items, which keeps the list short.
     *
     * @param  list<string>  $fields  The fields the form has rules for.
     * @return list<string>
     */
    public static function of(string $name, array $parameters, string $attribute, array $fields = []): array
    {
        // confirmed reads <field>_confirmation, unless it names another field.
        if ($name === 'Confirmed') {
            return [Str::before((string) ($parameters[0] ?? "{$attribute}_confirmation"), '.*')];
        }

        if (in_array($name, self::EVERY_PARAMETER_IS_A_FIELD, true)) {
            return array_map(fn (mixed $path) => Str::before((string) $path, '.*'), $parameters);
        }

        // Laravel reads a parameter that isn't a date as a field.
        if (in_array($name, self::DATE_COMPARISONS, true)) {
            $field = (string) ($parameters[0] ?? '');

            return $field === '' || Dates::parse($field) !== null ? [] : [Str::before($field, '.*')];
        }

        // unique reads the id to ignore from another field when that's written in brackets, like [id].
        if ($name === 'Unique') {
            return preg_match('/\[(.*)\]/', (string) ($parameters[2] ?? ''), $match) ? [$match[1]] : [];
        }

        $field = (string) ($parameters[0] ?? '');

        if ($field === '' || ! in_array($name, self::FIRST_PARAMETER_IS_A_FIELD, true)) {
            return [];
        }

        // gt, gte, lt and lte look for a field even when the parameter is a number. A number is a
        // server rule's parameter, so it's only listed when the form has a field of that name.
        if (is_numeric($field) && in_array($name, ['Gt', 'Gte', 'Lt', 'Lte'], true) && ! in_array($field, $fields, true)) {
            return [];
        }

        return [Str::before($field, '.*')];
    }
}
