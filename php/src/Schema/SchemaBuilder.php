<?php

namespace CodeNyra\PrecognitionPlus\Schema;

use Closure;
use CodeNyra\PrecognitionPlus\BrowserRule;
use CodeNyra\PrecognitionPlus\BrowserRules;
use CodeNyra\PrecognitionPlus\Support\Dates;
use Illuminate\Contracts\Translation\Translator;
use Illuminate\Contracts\Validation\ImplicitRule;
use Illuminate\Contracts\Validation\Validator;
use Illuminate\Support\Str;
use Illuminate\Translation\Translator as FileTranslator;
use Illuminate\Validation\Factory;
use Illuminate\Validation\Rules\AnyOf;
use Illuminate\Validation\Rules\Can;
use Illuminate\Validation\Rules\Enum;
use ReflectionProperty;
use Stringable;
use UnitEnum;

/** @internal */
final class SchemaBuilder
{
    private const MODIFIERS = ['Nullable', 'Bail', 'Sometimes'];

    /**
     * @param  list<string>  $changed  The rules the app registered a replacer or extension for, in snake_case.
     * @param  array<string, class-string<BrowserRule>|null>  $rules  The app's own browser rules, from config.
     * @param  Factory|null  $factory  The app's validator factory, for its extensions' messages and replacers.
     */
    public function __construct(
        private readonly Translator $translator,
        private readonly array $changed = [],
        private readonly array $rules = [],
        private readonly ?Factory $factory = null,
    ) {}

    /**
     * @param  array<string, mixed>  $rules
     * @param  array<string, string>  $messages
     * @param  array<string, string>  $attributes
     * @param  list<string>  $serverOnly  The fields #[ServerOnly] names, whose rules all stay on the server.
     * @param  list<string>  $cached  The fields #[BrowserCache] names, whose server answers the browser may reuse.
     * @return array<string, array{rules: list<array<string, mixed>>, server: bool, nullable: bool, type: string, sometimes?: true, depends?: list<string>, fresh?: true, expires?: int}>
     */
    public function build(array $rules, array $messages = [], array $attributes = [], array $serverOnly = [], array $cached = []): array
    {
        $handled = $this->handleMissingKeys(false);

        try {
            return $this->fields($rules, $messages, $attributes, $serverOnly, $cached);
        } finally {
            $this->handleMissingKeys($handled);
        }
    }

    /** Building looks up messages Laravel never shows, so the app's missing-key callback is paused meanwhile. */
    private function handleMissingKeys(bool $handle): bool
    {
        if (! $this->translator instanceof FileTranslator) {
            return $handle;
        }

        return Closure::bind(function () use ($handle) {
            [$handled, $this->handleMissingTranslationKeys] = [$this->handleMissingTranslationKeys, $handle];

            return $handled;
        }, $this->translator, FileTranslator::class)();
    }

    private function fields(array $rules, array $messages, array $attributes, array $serverOnly, array $cached): array
    {
        $resolver = new MessageResolver($this->translator, $messages, $attributes, $this->factory);
        // #[ServerOnly] and #[BrowserCache] cover the fields nested under the ones they name too.
        $private = array_merge(...array_map(fn (string $name) => [$name, "{$name}.*"], $serverOnly));
        $cache = array_merge(...array_map(fn (string $name) => [$name, "{$name}.*"], $cached));
        $read = array_map(fn (mixed $fieldRules) => RuleReader::read($fieldRules, array_keys($this->rules)), $rules);
        $names = array_map('strval', array_keys($rules));
        $starred = [];
        $skipping = [];

        // Collect the top-level names that have a * key, and the keys that may skip, by top-level name.
        foreach ($read as $key => [, , $skips]) {
            if (str_contains((string) $key, '*')) {
                $starred[self::top((string) $key)] = true;
            }

            if ($skips) {
                $skipping[self::top((string) $key)][] = (string) $key;
            }
        }

        $excludes = fn (string $top) => isset($skipping[$top]) || isset($skipping['*']) || ($top === '*' && $skipping !== []);
        $schema = [];

        foreach ($read as $attribute => [$fieldRules, $server, $skips, $unread, $wraps]) {
            $attribute = (string) $attribute;
            $top = self::top($attribute);

            // Leave the field out, so it goes to the server every time with every touched field,
            // when a * key may add rules to it, a skipping key may change it, or it has a rule that
            // wraps others, like Rule::when(), which can read fields that nothing here names. So
            // does a field named 0 with sometimes, which Laravel takes as present whenever the data
            // has a numbered key.
            if ($wraps
                || ($attribute === '0' && in_array('Sometimes', array_column($fieldRules, 0), true))
                || str_contains($attribute, '*')
                || isset($starred['*'])
                || (str_contains($attribute, '.') && isset($starred[$top]))
                || array_diff(array_merge($skipping[$top] ?? [], $skipping['*'] ?? []), [$attribute]) !== []) {
                continue;
            }

            $field = $this->field($attribute, $fieldRules, $server, $skips || Str::is($private, $attribute), Str::is($cache, $attribute), $unread, $resolver, $names);

            // Leave out fields whose rules read a field Laravel may exclude from the data.
            if (array_filter($field['depends'] ?? [], fn (string $path) => $excludes(self::top($path))) === []) {
                $schema[$attribute] = $field;
            }
        }

        return $schema;
    }

    /** The first segment, or * if it contains one, since that can match anything. */
    private static function top(string $name): string
    {
        $top = explode('.', $name)[0];

        return str_contains($top, '*') ? '*' : $top;
    }

    /**
     * @param  list<array{string, list<mixed>, mixed}>  $rules
     * @param  list<object>  $unread
     * @param  list<string>  $names  The fields the form has rules for.
     */
    private function field(string $attribute, array $rules, bool $server, bool $serverOnly, bool $cached, array $unread, MessageResolver $resolver, array $names): array
    {
        // The app's rule classes play no part in the size type, and Laravel's parser can't read them.
        $resolver->useRules($attribute, array_column(array_filter($rules, fn (array $read) => ! self::isClass($read[0], $read[2])), 2));
        $formats = array_values(array_filter($rules, fn (array $read) => $read[0] === 'DateFormat'));
        $field = new Field($attribute, $resolver->sizeType($attribute), isset($formats[0][1][0]) ? (string) $formats[0][1][0] : null);
        $nullable = false;
        $sometimes = false;
        $depends = [];
        $client = [];
        $expires = null;

        // The app's own code, like a rule class, a closure or a rule from Validator::extend(), might
        // read anything, so the browser doesn't keep its field's answers unless #[BrowserCache] names
        // the field. That goes for one with a browser half too, whose answer the server's includes.
        $fresh = false;

        foreach ($unread as $object) {
            $fresh = $fresh || self::changesOnItsOwn($object);
        }

        foreach ($rules as [$name, , $rule]) {
            $fresh = $fresh || self::isClass($name, $rule) || $resolver->isExtension($name);
        }

        $fresh = $fresh && ! $cached;

        foreach ($rules as [$name, $parameters, $rule]) {
            // Laravel reads these by name alone, whatever parameters they come with.
            if (in_array($name, self::MODIFIERS, true)) {
                $nullable = $nullable || $name === 'Nullable';
                $sometimes = $sometimes || $name === 'Sometimes';

                continue;
            }

            // A parameter that isn't text, like an array from an app's rule object, sends the field to the server.
            if (! self::isText($parameters)) {
                $server = true;

                continue;
            }

            array_push($depends, ...Dependencies::of($name, $parameters, $attribute, $names));

            // Leave it to the server when Laravel may skip the rules, or #[ServerOnly] names the field.
            $entry = $serverOnly ? null : $this->browserEntry($attribute, $name, $parameters, $rule, $field, $resolver);

            // A date in the rules, like one the app builds from today's, is only right until midnight,
            // so the browser fetches the rules again by then. In the last minute the server compares
            // it, until the next day's rules arrive.
            if ($entry !== null && in_array($name, Dependencies::DATE_COMPARISONS, true)) {
                $left = max(0, Dates::secondsLeft());
                $expires = min($expires ?? $left, $left);
                $entry = $expires > 0 ? $entry : null;
            }

            if ($entry === null) {
                $server = true;
                $fresh = $fresh || self::changesOnTheServer($name, $parameters, $field);

                continue;
            }

            $client[] = $entry;
        }

        $schema = ['rules' => $client, 'server' => $server, 'nullable' => $nullable, 'type' => $field->type];

        if ($sometimes) {
            $schema['sometimes'] = true;
        }

        if ($depends !== []) {
            $schema['depends'] = array_values(array_unique($depends));
        }

        if ($fresh) {
            $schema['fresh'] = true;
        }

        if ($expires !== null) {
            $schema['expires'] = $expires;
        }

        return $schema;
    }

    /**
     * Whether the server's answer to a rule the browser leaves to it can change while the field and
     * its depends don't, like a date comparison against now, which #[BrowserCache] doesn't cover.
     *
     * @param  list<mixed>  $parameters
     */
    private static function changesOnTheServer(string $name, array $parameters, Field $field): bool
    {
        // Laravel may read the parameter with the field's date_format.
        return in_array($name, Dependencies::DATE_COMPARISONS, true)
            && ($field->dateFormat !== null || Dates::parse((string) ($parameters[0] ?? '')) !== null);
    }

    /**
     * Whether a rule object's answer can change while its field doesn't. That's app code, and
     * Laravel's rules that wrap other rules or hold app code, like Rule::anyOf(), Rule::requiredIf()
     * with a closure, Rule::can() with its gate, or Password with rules added by rules(), which can
     * read other fields. A field with Rule::when() or an object Laravel casts to a rule string never
     * gets here, since it's left out.
     */
    private static function changesOnItsOwn(object $rule): bool
    {
        // A rule class of the app's returns before customRules is read, since it may have one of its own that isn't set yet.
        return $rule instanceof AnyOf || $rule instanceof Can || self::holdsAppCode($rule)
            || (property_exists($rule, 'customRules') && (new ReflectionProperty($rule, 'customRules'))->getValue($rule) !== []);
    }

    /** Whether the value is, or holds a few levels down, a closure or an object of the app's. */
    private static function holdsAppCode(mixed $value, int $depth = 3): bool
    {
        // A rule like Password keeps the validator it last ran with, and with it the app's extensions.
        if ($value instanceof Validator) {
            return false;
        }

        // An anonymous class is named after what it implements, like Illuminate\Contracts\Validation\ValidationRule@anonymous.
        if (is_object($value) && ! $value instanceof UnitEnum
            && (! str_starts_with($value::class, 'Illuminate\\') || str_contains($value::class, '@anonymous'))) {
            return true;
        }

        if ($depth === 0 || (! is_array($value) && ! is_object($value))) {
            return false;
        }

        foreach ((array) $value as $item) {
            if (self::holdsAppCode($item, $depth - 1)) {
                return true;
            }
        }

        return false;
    }

    /**
     * The rule as the browser gets it, or null when it stays on the server.
     *
     * @param  list<mixed>  $parameters
     * @return array{rule: string, params: list<string>, message: string, messages?: array<string|int, string>, implicit?: true}|null
     */
    private function browserEntry(string $attribute, string $name, array $parameters, mixed $rule, Field $field, MessageResolver $resolver): ?array
    {
        $class = self::isClass($name, $rule);
        $listed = array_key_exists($class ? $name : Str::snake($name), $this->rules);

        // Leave it to the server when a parameter isn't a string (compared strictly since 12.67 and
        // 13.26), or the app registered a replacer or extension, unless it also lists the rule and
        // so gives its browser half.
        if (array_filter($parameters, 'is_string') !== $parameters
            || (! $listed && in_array(Str::snake($rule instanceof Enum ? $rule::class : $name), $this->changed, true))) {
            return null;
        }

        // A listed extension that reads other fields stays on the server, and so does an app's rule
        // Laravel runs on empty fields, unless its PHP half says the check handles them.
        $app = $listed && ! $class && BrowserRules::named($name) === null;
        $implicit = $class ? $rule instanceof ImplicitRule || ($rule->implicit ?? false) : $app && $resolver->runsOnEmpty($name);
        $browser = BrowserRules::find($name, $rule, $this->rules);

        if (($app && $resolver->readsOtherFields($name)) || ($implicit && ! $browser?->runsOnEmpty())) {
            return null;
        }

        $params = $browser?->parameters($parameters, $field);

        if ($params === null || ! array_is_list($params) || array_filter($params, 'is_string') !== $params) {
            return null;
        }

        // Only build messages for browser rules, since a replacer can fail on others, like min without
        // a parameter. A rule class names its check and gives its messages in its browser rule, since
        // Laravel only learns them from $fail().
        if ($class) {
            $browserName = $browser->name();
            $texts = $browserName === null ? [] : ($browser->messages() ?? []);
            $messages = array_map(fn (mixed $text) => is_string($text) ? $resolver->objectMessageFor($attribute, $rule, [$text]) : null, $texts);
        } else {
            $browserName = Str::snake($name);
            $messages = [$rule instanceof Enum
                ? $resolver->enumMessageFor($attribute, $rule)
                : $resolver->messageFor($attribute, $name, $parameters)];
        }

        if ($messages === [] || in_array(null, $messages, true)) {
            return null;
        }

        return ['rule' => $browserName, 'params' => $params, 'message' => reset($messages)]
            + (count($messages) > 1 ? ['messages' => $messages] : [])
            + ($implicit ? ['implicit' => true] : []);
    }

    /** Whether RuleReader read this as one of the app's rule classes, which it names by class. */
    private static function isClass(string $name, mixed $rule): bool
    {
        return is_object($rule) && $rule::class === $name;
    }

    private static function isText(array $parameters): bool
    {
        foreach ($parameters as $parameter) {
            if (is_array($parameter) || (is_object($parameter) && ! $parameter instanceof Stringable)) {
                return false;
            }
        }

        return true;
    }
}
