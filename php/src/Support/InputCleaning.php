<?php

namespace CodeNyra\PrecognitionPlus\Support;

use Illuminate\Contracts\Http\Kernel;
use Illuminate\Foundation\Http\Middleware\ConvertEmptyStringsToNull;
use Illuminate\Foundation\Http\Middleware\TrimStrings;
use Illuminate\Http\Request;
use Illuminate\Support\Arr;
use Symfony\Component\HttpFoundation\InputBag;

/**
 * The browser trims text and turns empty text into null before it checks a value, the way Laravel
 * does by default. An app can turn either middleware off, have TrimStrings skip more fields, or
 * run the two the other way round.
 *
 * @internal
 */
final class InputCleaning
{
    /** The fields the browser doesn't trim. Keep in step with UNTRIMMED in js/src/core/utils.ts. */
    private const UNTRIMMED = ['current_password', 'password', 'password_confirmation'];

    private const BLANK = 'precognition-plus-blank';

    private const SPACES = 'precognition-plus-spaces';

    /**
     * The fields whose text the app cleans some other way than the browser. It sends a copy of the
     * request with a padded text in each field through the app's own middleware to find out. An
     * empty text has to come back as null, and so does one of only spaces, unless the app doesn't
     * trim, which the padded texts show.
     *
     * @param  list<string>  $fields
     * @return list<string>
     */
    public static function differences(Request $request, array $fields): array
    {
        // In this order, address comes before address.city, whose text then goes in its place.
        sort($fields, SORT_STRING);
        $input = [self::BLANK => '', self::SPACES => '  '];

        foreach ($fields as $field) {
            Arr::set($input, $field, ' x ');
        }

        $copy = clone $request;
        $copy->setJson(new InputBag($input));
        $copy->request = new InputBag($input);

        foreach (self::middleware($request) as $middleware) {
            app($middleware)->handle($copy, fn () => null);
        }

        $cleaned = $copy->isJson() ? $copy->json()->all() : $copy->request->all();
        $blanks = $cleaned[self::BLANK] !== null || $cleaned[self::SPACES] === '';

        return array_values(array_filter($fields, function (string $field) use ($cleaned, $blanks) {
            $text = Arr::get($cleaned, $field);

            return $blanks || (! is_array($text) && $text !== (in_array($field, self::UNTRIMMED, true) ? ' x ' : 'x'));
        }));
    }

    /** @return list<class-string> */
    private static function middleware(Request $request): array
    {
        $route = $request->route();
        $names = [...app(Kernel::class)->getGlobalMiddleware(), ...($route === null ? [] : app('router')->gatherRouteMiddleware($route))];

        return array_values(array_filter(
            array_map(fn (mixed $name) => is_string($name) ? explode(':', $name)[0] : '', $names),
            fn (string $name) => is_a($name, TrimStrings::class, true) || is_a($name, ConvertEmptyStringsToNull::class, true),
        ));
    }
}
