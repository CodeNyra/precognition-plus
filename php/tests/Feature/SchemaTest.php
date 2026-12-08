<?php

use CodeNyra\PrecognitionPlus\PrecognitionPlus;
use CodeNyra\PrecognitionPlus\Schema\SchemaBuilder;
use CodeNyra\PrecognitionPlus\Tests\Fixtures\Checked;
use CodeNyra\PrecognitionPlus\Tests\Fixtures\Plan;
use CodeNyra\PrecognitionPlus\Tests\Fixtures\Priority;
use CodeNyra\PrecognitionPlus\Tests\Fixtures\StoreUserRequest;
use CodeNyra\PrecognitionPlus\Tests\Fixtures\Suffix;
use Illuminate\Contracts\Validation\CompilableRules;
use Illuminate\Contracts\Validation\ParameterizedRule;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\Validator;
use Illuminate\Translation\Translator;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Password;
use Illuminate\Validation\Rules\Regex;
use Illuminate\Validation\Rules\Unique;

beforeEach(function () {
    $this->schema = PrecognitionPlus::schema((new StoreUserRequest)->setContainer(app()));
});

function schemaFor(array $rules): array
{
    return (new SchemaBuilder(app('translator')))->build($rules);
}

it('keeps client-only fields entirely in the browser', function () {
    expect($this->schema['name'])->toBe([
        'rules' => [
            ['rule' => 'required', 'params' => [], 'message' => 'Tell us your name.'],
            ['rule' => 'string', 'params' => [], 'message' => 'The name field must be a string.'],
            ['rule' => 'max', 'params' => ['255'], 'message' => 'The name field must not be greater than 255 characters.'],
        ],
        'server' => false,
        'nullable' => false,
        'type' => 'string',
    ]);
});

it('flags server rules without serializing them', function () {
    expect($this->schema['email']['server'])->toBeTrue()
        ->and(array_column($this->schema['email']['rules'], 'rule'))->toBe(['required', 'email'])
        ->and(json_encode($this->schema))->not->toContain('unique')
        ->and($this->schema['username']['server'])->toBeTrue()
        ->and($this->schema['website'])->toMatchArray(['rules' => [], 'server' => true])
        ->and($this->schema['avatar']['server'])->toBeTrue();
});

it('formats messages with Laravel, including custom attributes and size variants', function () {
    expect($this->schema['username']['rules'][1]['message'])
        ->toBe('The handle field must not be greater than 20 characters.')
        ->and($this->schema['age'])->toMatchArray(['nullable' => true, 'type' => 'numeric'])
        ->and($this->schema['age']['rules'][1]['message'])->toBe('The age field must be at least 18.');
});

it('resolves the confirmation field', function () {
    expect($this->schema['password']['rules'][2])->toMatchArray([
        'rule' => 'confirmed',
        'params' => ['password_confirmation'],
        'message' => 'The password field confirmation does not match.',
    ]);
});

it('turns Rule::in() into a browser rule', function () {
    expect($this->schema['role']['server'])->toBeFalse()
        ->and($this->schema['role']['rules'][1])->toMatchArray(['rule' => 'in', 'params' => ['admin', 'editor']]);
});

it('leaves rules whose message uses :input to the server', function () {
    $schema = (new SchemaBuilder(app('translator')))->build(
        ['code' => 'required|regex:/^[A-Z]{3}$/', 'tag' => 'starts_with::input', 'name' => 'max:3'],
        ['code.regex' => 'The code :input is not valid.'],
    );

    expect(array_column($schema['code']['rules'], 'rule'))->toBe(['required'])
        ->and($schema['code']['server'])->toBeTrue()
        ->and($schema['tag'])->toMatchArray(['rules' => [], 'server' => true])
        ->and($schema['name']['rules'][0]['rule'])->toBe('max');
});

it('sends regex patterns unchanged when PHP and JavaScript agree on them', function () {
    expect($this->schema['code']['rules'][0])->toMatchArray(['rule' => 'regex', 'params' => ['^[A-Z]{3}$', 'i', '0']])
        ->and($this->schema['letters']['rules'][0])->toMatchArray(['rule' => 'regex', 'params' => ['^\p{L}+$', 'u', '1']]);

    foreach (['extended', 'hex', 'posix', 'spaces', 'bytes'] as $field) {
        expect($this->schema[$field])->toMatchArray(['rules' => [], 'server' => true]);
    }
});

it('only runs patterns in the browser that both engines read the same way', function () {
    $browser = [
        'phone' => '/^\+?\d{7,15}$/',
        'name' => '/^[A-Za-z]+ [A-Za-z]+$/',
        'colour' => '#^\#[0-9a-f]{6}$#i',
        'any' => '/^.{3,20}$/s',
        'lazy' => '/^a+?b{2,}?$/',
        'password' => '/^(?=.*[a-z])(?!.*\s).{8,}$/',
        'anchored lookahead' => '/^(?=a)\S*a/',
        'lookahead in a group with a choice' => '/^(?:(?=a)\S*a|b)/',
        'anchored choice and counted repeat' => '/^(?:ab|a)[bc]{0,2}b*b/',
        'email' => '/^\S+@\S+\.\S+$/',
        'optional' => '/^a?b?c?$/',
        'alternatives' => '/^(?:\w|\d)(?:\w|\d)(?:\w|\d)$/',
        'unicode' => '/^\d+$/u',
        'categories' => '/^[\p{L}\p{M}\-]+[\P{N}]$/u',
        'connector in a class' => '/^\w+[\p{Pc}]\w+$/u',
        'slash' => '/^a\/b$/u',
        'caseless' => '/^\p{L}+$/iu',
    ];
    $server = [
        'anchors' => '/\A[a-z]+\z/',
        'multiline' => '/^[a-z]+$/m',
        'hex' => '/^\x41$/',
        'property' => '/^\pL+$/',
        'named' => '/^(?<year>\d{4})$/',
        'lookbehind' => '/(?<=a)b/',
        'quantifier' => '/^a{,3}$/',
        'possessive' => '/^a++$/',
        'verb' => '/^a(*FAIL)|^b$/',
        'accented' => '/^[a-zé]+$/',
        'repeated flag' => '/^a$/ii',
        // Nine or more repeats or choices, which take JavaScript seconds on short text when they overlap.
        'costly' => '/^a*b*c*d*e*f*g*h*i*$/',
        // With the u flag, JavaScript throws on these, or reads them differently.
        'property without u' => '/^\p{L}+$/',
        'one letter' => '/^\pL+$/u',
        'script' => '/^\p{Latin}+$/u',
        'pcre only' => '/^\p{Xan}+$/u',
        'escaped dash' => '/^a\-b$/u',
        'escaped hash' => '#^\#\d$#u',
        'optional lookahead' => '/^(?=a)?a$/u',
        // Some PCRE2 versions miss matches of a pattern they don't anchor, like the first of these on
        // a, the third on ab and the fourth on a.
        'unanchored lookahead' => '/(?=a)\S*a/',
        'lookahead after a choice' => '/^b|(?=a)\S*a/',
        'unanchored choice' => '/(?:ab|a)b*b/',
        'unanchored counted repeat' => '/x?a[bc]{0,2}/',
        'choice outside a group' => '/\bfoo\b|^[\w\s.,-]*$/',
        'caseless uppercase' => '/^\p{Lu}+$/iu',
        'caseless not lowercase' => '/^[\P{Ll}]+$/iu',
        // PHP makes \P{L}+ possessive here, so it never matches.
        'negated category' => '/^\P{L}+\P{N}$/u',
        // And \w+ here, though \w matches _, so it never matches snake_case.
        'connector' => '/^\w+\p{Pc}\w+$/u',
    ];
    $schema = schemaFor(array_map(fn (string $pattern) => ["regex:{$pattern}"], [...$browser, ...$server]));

    foreach ($browser as $field => $pattern) {
        expect($schema[$field]['rules'][0]['params'][0])->toBe(substr($pattern, 1, strrpos($pattern, $pattern[0]) - 1));
    }

    foreach (array_keys($server) as $field) {
        expect($schema[$field])->toMatchArray(['rules' => [], 'server' => true]);
    }
});

it('keeps repeated groups on the server', function () {
    $schema = schemaFor([
        'nested' => 'regex:/^(a+)+$/',
        'choice' => 'regex:/^(a|ab)*c$/',
        'flat' => 'regex:/^(?:ab)+$/',
        'counted' => 'regex:/^(ab){2}$/',
        'optional' => 'regex:/^(\d{3}-)?\d{4}$/',
    ]);

    foreach (['nested', 'choice', 'flat', 'counted'] as $field) {
        expect($schema[$field])->toMatchArray(['rules' => [], 'server' => true]);
    }

    expect($schema['optional']['rules'][0]['params'])->toBe(['^(\d{3}-)?\d{4}$', '', '1']);
});

it('sends how slow each pattern can get, so the browser knows how much text to check', function () {
    $costs = [
        'fixed' => ['/^[A-Z]{3}$/', '0'],
        'repeat' => ['/^\d+$/', '1'],
        'unanchored' => ['/\d+/', '2'],
        'choices' => ['/^(?:jpg|png|gif)$/', '3'],
        'lazy' => ['/^a+?b{2,}?$/', '2'],
        'name' => ["/^[\p{L}\p{M}'-]{2,} +[\p{L}\p{M}'-]{2,}[\p{L}\p{M} '-]*$/u", '4'],
        // JavaScript runs a lookahead again each time it backtracks to it.
        'lookaheads' => ['/^(?=.*[a-z])(?=.*\d).{8,}$/', '5'],
        'most' => ['/^a*b*c*d*e*f*g*h*$/', '8'],
    ];
    $schema = schemaFor(array_map(fn (array $cost) => ["regex:{$cost[0]}"], $costs));

    foreach ($costs as $field => [, $cost]) {
        expect($schema[$field]['rules'][0]['params'][2])->toBe($cost);
    }
});

it('sends boolean:strict to the browser', function () {
    $schema = schemaFor(['agree' => 'boolean:strict', 'loose' => 'boolean:loose']);

    expect($schema['agree']['rules'][0])->toMatchArray(['rule' => 'boolean', 'params' => ['strict']])
        ->and($schema['loose'])->toMatchArray(['rules' => [], 'server' => true]);
});

it('lists the other fields a server rule reads', function () {
    expect($this->schema['company'])->toMatchArray(['server' => true, 'depends' => ['account_type']])
        ->and($this->schema['company']['rules'][0]['rule'])->toBe('max')
        ->and($this->schema['contact']['depends'])->toBe(['email', 'phone'])
        ->and($this->schema['name'])->not->toHaveKey('depends');
});

// Laravel looks for a field named like the parameter first, and fails the rule when it finds one
// next to a number. Without such a field in the form, the number stays on the server with its rule.
it('lists the field that gt, gte, lt and lte look for when the parameter is a number and the form has that field', function () {
    $schema = schemaFor(['0' => 'numeric', 'amount' => 'numeric|gt:0|lte:10.5', 'total' => 'numeric|gte:amount']);

    expect($schema['amount']['depends'])->toBe(['0'])
        ->and($schema['total']['depends'])->toBe(['amount'])
        ->and(schemaFor(['bid' => 'numeric|gt:4237|lte:99999.5'])['bid'])->not->toHaveKey('depends')
        ->and(Validator::make(['amount' => 5], ['amount' => 'numeric|gt:0'])->passes())->toBeTrue()
        ->and(Validator::make(['amount' => 5, '0' => 1], ['amount' => 'numeric|gt:0'])->passes())->toBeFalse();
});

it('lists every field that different and exclude_without read', function () {
    $schema = schemaFor(['x' => 'string|different:a,b', 'y' => 'exclude_without:a,b|required']);

    expect($schema['x']['depends'])->toBe(['a', 'b'])
        ->and($schema['y']['depends'])->toBe(['a', 'b']);
});

it('lists the field that unique takes the ignored id from', function () {
    $schema = schemaFor(['email' => 'unique:users,email,[id]', 'name' => 'unique:users,name,5']);

    expect($schema['email']['depends'])->toBe(['id'])
        ->and($schema['name'])->not->toHaveKey('depends');
});

it('sends date comparisons against a date written as YYYY-MM-DD to the browser, until a minute before midnight', function () {
    Date::setTestNow('2026-12-02 23:58:00');

    $schema = schemaFor([
        'ends_at' => 'required|date|after:2031-02-03',
        'born' => [Rule::date()->beforeOrEqual(today()->subYears(18))],
        'formatted' => 'date_format:Y-m-d|before:2031-02-03',
    ]);

    expect($schema['ends_at'])->toMatchArray(['server' => false, 'expires' => 60])
        ->and($schema['ends_at'])->not->toHaveKey('fresh')
        ->and($schema['ends_at']['rules'][1])->toBe(['rule' => 'date', 'params' => [], 'message' => 'The ends at field must be a valid date.'])
        ->and($schema['ends_at']['rules'][2])->toBe(['rule' => 'after', 'params' => ['2031-02-03'], 'message' => 'The ends at field must be a date after 2031-02-03.'])
        ->and($schema['born']['rules'][1])->toMatchArray(['rule' => 'before_or_equal', 'params' => ['2008-12-02']])
        ->and(array_column($schema['formatted']['rules'], 'params'))->toBe([['Y-m-d'], ['2031-02-03']]);
});

it('keeps date comparisons on the server in the last minute before midnight, until the browser has the next rules', function () {
    Date::setTestNow('2026-12-02 23:59:30');

    $schema = schemaFor(['ends_at' => 'required|after:2031-02-03', 'starts_at' => 'required|after:now']);

    expect($schema['ends_at'])->toMatchArray(['server' => true, 'fresh' => true, 'expires' => 0])
        ->and(array_column($schema['ends_at']['rules'], 'rule'))->toBe(['required'])
        // A comparison that stays on the server anyway has nothing to fetch again.
        ->and($schema['starts_at'])->not->toHaveKey('expires');
});

// The rules only go stale at the app's midnight, and text like today moves on at the midnight of
// whatever zone Laravel reads it in.
it('leaves a date written any other way to the server', function () {
    Date::setTestNow('2026-12-02 12:00:00');

    $schema = schemaFor([
        'today' => 'after_or_equal:today',
        'named' => 'after_or_equal:today UTC',
        'midnight' => 'after_or_equal:2026-12-02 00:00:00',
        'zoned' => 'after_or_equal:2026-12-02T00:00:00+00:00',
        'impossible' => 'before:2026-02-30',
        'zero' => 'before:0000-01-01',
    ]);

    foreach ($schema as $field => $read) {
        expect($read, $field)->toMatchArray(['rules' => [], 'server' => true]);
    }
});

// Laravel reads both with Date::parse(), or both with the date_format, so the dates keep their order
// whatever zone PHP works in and whatever zone the app's date factory reads them in.
it('compares a date written as YYYY-MM-DD as text, as Laravel does', function (string $zone, ?string $dates, string $day) {
    // Some systems keep old names like CET out of their time zone data.
    if (! @date_default_timezone_set($zone)) {
        test()->markTestSkipped("This PHP has no {$zone} time zone.");
    }
    Date::setTestNow('2026-01-15 12:00:00');

    match ($dates) {
        'bogota' => Date::use(new \Carbon\Factory(['timezone' => 'America/Bogota'])),
        'paris' => Date::use(new \Carbon\Factory(['timezone' => 'Europe/Paris'])),
        'closure' => Date::use(fn (DateTimeInterface $date) => $date->setTimezone('America/Bogota')),
        'text' => Date::use(DateTimeImmutable::class),
        null => null,
    };

    try {
        $next = fn (string $step) => date('Y-m-d', strtotime("{$day} {$step} UTC"));
        $orders = ['after' => [1], 'after_or_equal' => [0, 1], 'before' => [-1], 'before_or_equal' => [-1, 0], 'date_equals' => [0]];

        foreach (['', 'date_format:Y-m-d|'] as $format) {
            foreach ($orders as $name => $passes) {
                $rule = "{$format}{$name}:{$day}";
                expect(array_column(schemaFor(['day' => $rule])['day']['rules'], 'params'))->toContain([$day]);

                foreach ([$next('-1 day'), $day, $next('+1 day')] as $value) {
                    expect(Validator::make(['day' => $value], ['day' => $rule])->passes(), "{$rule} with {$value}")->toBe(in_array($value <=> $day, $passes, true));
                }
            }
        }
    } finally {
        Date::useDefault();
        date_default_timezone_set(config('app.timezone'));
    }
})->with([
    // Midnight came twice that night, and Bogota's was the second.
    'Havana, with dates read in Bogota' => ['America/Havana', 'bogota', '2024-11-03'],
    'Havana, the night midnight comes twice' => ['America/Havana', null, '2025-11-02'],
    'Havana, the night midnight is skipped' => ['America/Havana', null, '2026-03-08'],
    // Carbon builds CET from its name as a fixed offset that knows no summer time.
    'CET in summer' => ['CET', null, '2026-07-13'],
    'dates read in Paris' => ['UTC', 'paris', '2026-07-13'],
    'a closure that moves dates to Bogota' => ['UTC', 'closure', '2026-06-15'],
    'a date class built from text' => ['America/Chicago', 'text', '2026-11-01'],
    // Apia skipped 2011-12-30.
    'Apia, the day before the one it skipped' => ['Pacific/Apia', null, '2011-12-29'],
    'Apia, the day after the one it skipped' => ['Pacific/Apia', null, '2012-01-01'],
]);

// Laravel reads 2011-12-30 in Apia as the midnight that starts 2011-12-31, so the two are equal.
it('leaves a date to the server when the clocks skip it or the day next to it', function () {
    date_default_timezone_set('Pacific/Apia');
    Date::setTestNow('2026-01-15 12:00:00');

    try {
        foreach (['', 'date_format:Y-m-d|'] as $format) {
            $schema = schemaFor(['skipped' => "{$format}after:2011-12-30", 'next' => "{$format}before:2011-12-31"]);

            expect(Validator::make(['day' => '2011-12-31'], ['day' => "{$format}after:2011-12-30"])->passes())->toBeFalse()
                ->and(Validator::make(['day' => '2011-12-30'], ['day' => "{$format}before:2011-12-31"])->passes())->toBeFalse()
                ->and(array_column($schema['skipped']['rules'], 'rule'))->not->toContain('after')
                ->and(array_column($schema['next']['rules'], 'rule'))->not->toContain('before')
                ->and($schema['skipped']['server'])->toBeTrue()
                ->and($schema['next']['server'])->toBeTrue();
        }
    } finally {
        date_default_timezone_set(config('app.timezone'));
    }
});

it('counts midnight in the app timezone', function () {
    date_default_timezone_set('Asia/Tokyo');

    try {
        // 23:58 in Tokyo.
        Date::setTestNow(Date::parse('2026-12-02 14:58:00', 'UTC'));

        expect(schemaFor(['born' => 'before_or_equal:2000-01-01'])['born']['expires'])->toBe(60);
    } finally {
        date_default_timezone_set(config('app.timezone'));
    }
});

it("counts the seconds to midnight when the app's dates aren't Carbon's", function (mixed $dates) {
    Date::setTestNow('2026-12-02 12:00:00');
    Date::use($dates);

    try {
        expect(schemaFor(['born' => 'before_or_equal:2000-01-01'])['born']['expires'])->toBe(43140);
    } finally {
        Date::useDefault();
    }
})->with([
    'a class' => [DateTimeImmutable::class],
    'a closure' => [fn () => fn (DateTimeInterface $date) => DateTimeImmutable::createFromInterface($date)],
]);

// An app that builds the date in the rule from today reads it in the zone PHP works in, before the
// closure moves it to Bogota, where it's 17:00.
it("counts to the midnight of the zone PHP works in when the app's date factory is a closure that moves dates to another", function () {
    Date::setTestNow('2026-06-15 22:00:00');
    Date::use(fn (DateTimeInterface $date) => $date->setTimezone('America/Bogota'));

    try {
        expect(schemaFor(['born' => 'before_or_equal:2000-01-01'])['born']['expires'])->toBe(7140);
    } finally {
        Date::useDefault();
    }
});

// In Chicago a date class built from the clock's text reads 01:10 as the first of the two, an hour early.
it("leaves date comparisons to the server until the clocks have gone back when the app's dates are built from text", function (string $utc, int $expires) {
    date_default_timezone_set('America/Chicago');

    try {
        Date::setTestNow(Date::createFromTimestamp(strtotime("{$utc} UTC"), 'America/Chicago'));
        Date::use(DateTimeImmutable::class);

        $born = schemaFor(['born' => 'before_or_equal:2000-01-01'])['born'];

        expect($born['expires'])->toBe($expires)
            ->and($born['server'])->toBe($expires === 0);
    } finally {
        Date::useDefault();
        date_default_timezone_set(config('app.timezone'));
    }
})->with([
    '01:10 for the second time' => ['2026-11-01 07:10:00', 0],
    '02:10, an hour later' => ['2026-11-01 08:10:00', 78540],
]);

it('leaves date comparisons to the server when the clocks change around midnight', function (string $zone, string $utc, int $expires) {
    date_default_timezone_set($zone);

    try {
        Date::setTestNow(Date::createFromTimestamp(strtotime("{$utc} UTC"), $zone));

        $born = schemaFor(['born' => 'before_or_equal:2000-01-01'])['born'];

        expect($born['expires'])->toBe($expires)
            ->and($born['server'])->toBe($expires === 0);
    } finally {
        date_default_timezone_set(config('app.timezone'));
    }
})->with([
    // 23:50 on 1 November 2025. The hour from midnight came twice that night, and PHP's midnight is the
    // second. Cuba kept summer time through November 2026, so that year's dates don't show it.
    'Havana, the night the clocks go back' => ['America/Havana', '2025-11-02 03:50:00', 0],
    'Havana, the night before' => ['America/Havana', '2025-11-01 03:50:00', 540],
    // 23:30 on 27 March. The same time on the 28th is skipped, so PHP's next day is the 29th.
    'Nuuk, the eve of the clocks going forward' => ['America/Nuuk', '2026-03-28 01:30:00', 0],
    'Nuuk, the night before' => ['America/Nuuk', '2026-03-27 01:30:00', 1740],
]);

it('leaves the date comparisons Laravel reads some other way to the server', function () {
    Date::setTestNow('2026-12-02 12:00:00');

    $schema = schemaFor([
        'soon' => 'after:now',
        'formatted' => 'date_format:d/m/Y|after:01/02/2031',
        // The browser compares dates as text, so a year of five digits would sort before 2031.
        'far' => 'after:+10000-01-01',
        'later' => 'before:today +8000 years',
        // With date_format, Laravel reads the date in the rule with that format, which takes it as the year 99.
        'short' => 'date_format:Y-m-d|before:99-12-31',
        'starts_at' => 'required|before:ends_at',
        'ends_at' => 'required',
    ]);

    expect($schema['soon'])->toMatchArray(['rules' => [], 'server' => true, 'fresh' => true])
        ->and($schema['formatted'])->toMatchArray(['rules' => [], 'server' => true, 'fresh' => true])
        ->and($schema['far'])->toMatchArray(['rules' => [], 'server' => true])
        ->and($schema['later'])->toMatchArray(['rules' => [], 'server' => true])
        ->and($schema['short']['server'])->toBeTrue()
        ->and(array_column($schema['short']['rules'], 'rule'))->toBe(['date_format'])
        ->and($schema['starts_at'])->toMatchArray(['server' => true, 'depends' => ['ends_at']])
        ->and($schema['starts_at'])->not->toHaveKey('fresh')
        ->and(array_column($schema['starts_at']['rules'], 'rule'))->toBe(['required']);
});

it('asks the server every time about fields with rule code from the app', function () {
    Validator::extend('even', fn (string $attribute, mixed $value) => $value % 2 === 0);

    $schema = (new SchemaBuilder(app('translator'), ['even'], [], app('validator')))->build([
        'closure' => ['required', fn (string $attribute, mixed $value, Closure $fail) => null],
        'object' => ['required', new Checked],
        'anonymous' => ['required', new class implements ValidationRule
        {
            public function validate(string $attribute, mixed $value, Closure $fail): void {}
        }],
        'extension' => 'required|even',
        'unique' => ['required', Rule::unique('users')],
        'password' => ['required', Password::min(8)],
        'exists' => 'required|exists:users,id',
    ]);

    foreach (['closure', 'object', 'anonymous', 'extension'] as $field) {
        expect($schema[$field], $field)->toMatchArray(['server' => true, 'fresh' => true]);
    }

    foreach (['unique', 'password', 'exists'] as $field) {
        expect($schema[$field]['server'])->toBeTrue()
            ->and($schema[$field])->not->toHaveKey('fresh');
    }
});

it("asks the server every time about Laravel's rules that wrap other rules or hold app code", function () {
    $schema = schemaFor([
        'required_if_closure' => [Rule::requiredIf(fn () => request('type') === 'business')],
        'any_of' => [Rule::anyOf([['required_if:type,business'], ['nullable']])],
        'unique_where' => [Rule::unique('users')->where(fn ($query) => $query->where('team_id', 1))],
        'unique_app_rule' => ['required', Password::min(8)->rules([new Checked])],
        // Rules added with rules() can read other fields, and a gate is app code.
        'password_rules' => ['required', Password::min(8)->rules(['different:email'])],
        'email_rules' => ['required', Rule::email()->rules(['ends_with:@example.com'])],
        'can' => ['required', Rule::can('pick')],
        'required_if_bool' => [Rule::requiredIf(true)],
        'unique' => [Rule::unique('users')->ignore(5)],
        'enum' => [Rule::enum(Priority::class)->only([Priority::High])],
    ]);

    foreach (['required_if_closure', 'any_of', 'unique_where', 'unique_app_rule', 'password_rules', 'email_rules', 'can'] as $field) {
        expect($schema[$field], $field)->toMatchArray(['server' => true, 'fresh' => true]);
    }

    foreach (['required_if_bool', 'unique', 'enum'] as $field) {
        expect($schema[$field], $field)->not->toHaveKey('fresh');
    }
});

it("doesn't read customRules on a rule class of the app's", function () {
    $rule = new class implements ValidationRule
    {
        private array $customRules;

        public function validate(string $attribute, mixed $value, Closure $fail): void {}
    };

    expect(schemaFor(['sku' => ['required', $rule]])['sku'])->toMatchArray(['server' => true, 'fresh' => true]);
});

it('ignores the validator a rule like Password keeps from its last run', function () {
    Validator::extend('even', fn (string $attribute, mixed $value) => $value % 2 === 0);
    // Password::defaults() given an object hands every form the same rule, which has run by the build.
    $password = Password::min(8);
    Validator::make(['password' => 'abcdefgh'], ['password' => $password])->passes();

    expect(schemaFor(['password' => ['required', $password]])['password'])->not->toHaveKey('fresh');
});

it('lists the fields a rule reads through a path with a *', function () {
    $schema = schemaFor([
        'notify' => 'required|in_array:*.email',
        'sku' => 'required|in_array:items.*.sku',
        'gift' => 'required_with:items.*.sku',
    ]);

    expect($schema['notify']['depends'])->toBe(['*.email'])
        ->and($schema['sku']['depends'])->toBe(['items'])
        ->and($schema['gift']['depends'])->toBe(['items']);
});

it('keeps the answers of app code for the fields #[BrowserCache] names, but not of a date or another field it reads', function () {
    Validator::extend('even', fn (string $attribute, mixed $value) => $value % 2 === 0);

    $schema = (new SchemaBuilder(app('translator'), ['even'], [], app('validator')))->build([
        'closure' => ['required', fn (string $attribute, mixed $value, Closure $fail) => null],
        'extension' => 'required|even',
        'can' => ['required', Rule::can('pick')],
        'address.zip' => ['required', new Checked],
        'other' => ['required', new Checked],
        'soon' => ['required', new Checked, 'after:tomorrow'],
        'repeat' => ['required', new Checked, 'same:other'],
    ], cached: ['closure', 'extension', 'can', 'address', 'soon', 'repeat']);

    foreach (['closure', 'extension', 'can', 'address.zip', 'repeat'] as $field) {
        expect($schema[$field], $field)->toMatchArray(['server' => true])
            ->and($schema[$field])->not->toHaveKey('fresh');
    }

    expect($schema['other']['fresh'])->toBeTrue()
        ->and($schema['soon']['fresh'])->toBeTrue()
        ->and($schema['repeat']['depends'])->toBe(['other']);
});

it('leaves array fields to the server', function () {
    expect($this->schema)->not->toHaveKey('items.*.sku');
});

it('sends rules that only read the value to the browser', function () {
    $schema = schemaFor([
        'username' => 'required|alpha_dash:ascii|starts_with:a,b|size:8',
        'slug' => 'not_regex:/^admin/i',
        'pin' => 'digits:4',
        'price' => 'decimal:2',
        'terms' => 'accepted',
        'id' => 'uuid',
        'versioned' => 'uuid:4',
        'tags' => 'list|in:a,b',
        'scores' => 'array|numeric|in:1,2',
        'choices' => 'array|in:a,b',
    ]);

    expect(array_column($schema['username']['rules'], 'rule'))->toBe(['required', 'alpha_dash', 'starts_with', 'size'])
        ->and($schema['username'])->toMatchArray(['server' => false, 'type' => 'string'])
        ->and($schema['username']['rules'][3]['message'])->toBe('The username field must be 8 characters.')
        ->and($schema['slug']['rules'][0])->toMatchArray(['rule' => 'not_regex', 'params' => ['^admin', 'i', '0']])
        ->and($schema['pin']['rules'][0])->toMatchArray(['rule' => 'digits', 'params' => ['4'], 'message' => 'The pin field must be 4 digits.'])
        ->and($schema['price']['type'])->toBe('numeric')
        ->and($schema['terms']['rules'][0]['rule'])->toBe('accepted')
        ->and($schema['id']['rules'][0]['rule'])->toBe('uuid')
        ->and($schema['versioned'])->toMatchArray(['rules' => [], 'server' => true])
        ->and(array_column($schema['tags']['rules'], 'rule'))->toBe(['in'])
        ->and($schema['tags']['server'])->toBeTrue()
        ->and(array_column($schema['scores']['rules'], 'rule'))->toBe(['numeric', 'in'])
        ->and($schema['scores']['server'])->toBeTrue()
        ->and($schema['choices']['type'])->toBe('array')
        ->and($schema['choices']['rules'][0]['rule'])->toBe('in');
});

it('builds messages only for rules that go to the browser', function () {
    // A min without its parameter would make Laravel's message replacer warn.
    set_error_handler(fn () => throw new ErrorException('A rule left to the server got a message.'));

    try {
        expect(schemaFor(['bare' => 'min'])['bare'])->toMatchArray(['rules' => [], 'server' => true]);
    } finally {
        restore_error_handler();
    }
});

it('leaves a pure enum to the server', function () {
    eval('enum Mood { case Happy; case Sad; }');

    expect(schemaFor(['mood' => [Rule::enum('Mood')]])['mood'])->toMatchArray(['rules' => [], 'server' => true]);
});

it('only sends size and digit rules with plain number parameters', function () {
    $schema = schemaFor([
        'price' => 'numeric|max:9.99',
        'exponent' => 'max:1e3',
        'short' => 'between:1',
        'code' => 'digits:4.5',
    ]);

    expect($schema['price']['rules'][1])->toMatchArray(['rule' => 'max', 'params' => ['9.99']])
        ->and($schema['exponent'])->toMatchArray(['rules' => [], 'server' => true])
        ->and($schema['short'])->toMatchArray(['rules' => [], 'server' => true])
        ->and($schema['code'])->toMatchArray(['rules' => [], 'server' => true]);
});

it('leaves files and their kilobyte sizes to the server', function () {
    $schema = schemaFor([
        'avatar' => 'required|file|max:2048',
        'photo' => 'file|extensions:jpg,png',
        'upload' => 'file|integer|max:100',
    ]);

    expect(array_column($schema['avatar']['rules'], 'rule'))->toBe(['required'])
        ->and($schema['avatar'])->toMatchArray(['server' => true, 'type' => 'file'])
        ->and($schema['photo'])->toMatchArray(['rules' => [], 'server' => true, 'type' => 'file'])
        ->and(array_column($schema['upload']['rules'], 'rule'))->toBe(['integer'])
        ->and($schema['upload']['server'])->toBeTrue();
});

it("sends sizes regardless of PHP's precision setting", function () {
    $precision = ini_set('precision', '10');

    try {
        expect(array_column(schemaFor(['price' => 'numeric|max:9.99'])['price']['rules'], 'rule'))->toBe(['numeric', 'max']);
    } finally {
        ini_set('precision', $precision);
    }
});

it('reads rule objects that stand for string rules', function () {
    $schema = schemaFor([
        'role' => ['required', Rule::notIn(['root'])],
        'plan' => [Rule::enum(Plan::class)->except([Plan::Team])],
        'priority' => [Rule::enum(Priority::class)],
        'age' => [Rule::numeric()->integer()->min(18)],
        'company' => [Rule::requiredIf(fn () => true)],
    ]);

    expect($schema['role']['server'])->toBeFalse()
        ->and($schema['role']['rules'][1])->toMatchArray(['rule' => 'not_in', 'params' => ['root']])
        ->and($schema['plan']['rules'][0])->toBe(['rule' => 'enum', 'params' => ['string', 'free', 'pro'], 'message' => 'The selected plan is invalid.'])
        ->and($schema['priority']['rules'][0]['params'])->toBe(['int', '1', '2'])
        ->and(array_column($schema['age']['rules'], 'rule'))->toBe(['numeric', 'integer', 'min'])
        ->and($schema['age']['type'])->toBe('numeric')
        ->and($schema['company'])->toMatchArray(['rules' => [], 'server' => true]);
});

it('lists the confirmation field as a dependency', function () {
    $schema = schemaFor([
        'password' => ['required', 'confirmed', fn ($attribute, $value, $fail) => null],
        'pin' => 'required|confirmed:pin_again',
    ]);

    expect($schema['password']['depends'])->toBe(['password_confirmation'])
        ->and($schema['pin']['depends'])->toBe(['pin_again']);
});

it('leaves confirmed to the server when its field has a *', function () {
    $schema = schemaFor(['top' => 'confirmed:*', 'pin' => 'confirmed:codes.*']);

    expect($schema['top'])->toMatchArray(['rules' => [], 'server' => true])
        ->and($schema['pin'])->toMatchArray(['rules' => [], 'server' => true]);
});

it('leaves out fields that a * key or a skipping parent also covers', function () {
    $schema = schemaFor([
        'user.name' => 'required',
        'user.*' => 'string|max:3',
        'shipping' => 'exclude_if:same,true|array',
        'shipping.street' => 'required|max:100',
        'vat' => [['exclude_if', 'type', 'a,b'], 'required'],
        'tags' => ['array', ['in', 'a', 'b']],
        // Matched by top-level name, so a * key leaves out every field under its name, and a key
        // that may skip leaves out every other field under its name.
        'orders' => 'required|array',
        'orders.*.sku' => 'required',
        'orders.note' => 'max:5',
        'address' => 'array',
        'address.zip' => 'exclude_if:t,1',
    ]);

    expect($schema)->not->toHaveKeys(['user.name', 'shipping.street', 'orders.note', 'address'])
        ->and($schema)->toHaveKeys(['orders', 'address.zip'])
        ->and($schema['shipping'])->toMatchArray(['rules' => [], 'server' => true, 'depends' => ['same']])
        ->and($schema['vat'])->toMatchArray(['rules' => [], 'server' => true, 'depends' => ['type']])
        ->and($schema['tags']['rules'][0])->toMatchArray(['rule' => 'in', 'params' => ['a', 'b']]);
});

it('matches keys with a * in linear time', function () {
    // Keys built from the input, like answers.a*a*a*b, used to take PCRE milliseconds each.
    $stars = array_map(fn (int $i) => 'answers.'.str_repeat('a*', 20)."b{$i}", range(1, 50));
    $names = array_map(fn (int $i) => 'answers.'.str_repeat('a', 200).$i, range(1, 50));
    $start = microtime(true);
    $schema = schemaFor(array_fill_keys([...$stars, ...$names], 'max:3'));

    expect(microtime(true) - $start)->toBeLessThan(1.0)
        ->and($schema)->toBe([])
        ->and(schemaFor(['items.a*' => 'max:3', 'items.b' => 'string']))->toBe([]);
});

it('leaves out fields under Rule::forEach()', function () {
    $schema = schemaFor([
        'items.0.name' => 'required',
        'items.*' => Rule::forEach(fn () => ['name' => 'max:3']),
        'shipping' => [Rule::forEach(fn () => ['exclude'])],
        'shipping.street' => 'required',
    ]);

    expect($schema)->toBe([]);
});

it('leaves out fields that read a field Laravel may exclude', function () {
    $schema = schemaFor([
        'a' => 'exclude_if:t,1',
        'a.x' => 'string',
        'b' => 'confirmed:a.x',
        'c' => 'required_with:a',
        'items.*' => 'exclude_unless:t,2',
        'e' => 'required_with:items.0.price',
        'z.y' => 'exclude_if:t,1',
        'h' => 'required_with:z',
        // Only the top-level name counts.
        'rows.*.note' => 'exclude_if:t,1',
        'g' => 'required_with:rows.0.price',
        'd' => 'confirmed:other',
    ]);

    expect($schema)->not->toHaveKeys(['b', 'c', 'e', 'h', 'g'])
        ->and($schema)->toHaveKeys(['a', 'd']);
});

it('treats any rule Laravel compiles from the data like Rule::forEach()', function () {
    $rule = new class implements CompilableRules
    {
        public function compile($attribute, $value, $data = null, $context = null)
        {
            return (object) ['rules' => [$attribute => ['exclude']], 'implicitAttributes' => []];
        }
    };
    $schema = schemaFor(['x' => [$rule, 'required'], 'shipping' => [$rule], 'shipping.street' => 'required']);

    expect($schema)->toBe([]);
});

it('leaves a field with Rule::excludeUnless() to the server', function () {
    expect(schemaFor(['code' => [Rule::excludeUnless(true), 'required']])['code'])->toMatchArray(['rules' => [], 'server' => true]);
})->skip(! method_exists(Rule::class, 'excludeUnless'), 'Laravel releases with Rule::excludeUnless()');

it('marks fields that have sometimes', function () {
    $schema = schemaFor(['nickname' => 'sometimes|required|max:5', 'name' => 'required']);

    expect($schema['nickname'])->toMatchArray(['sometimes' => true, 'server' => false])
        ->and(array_column($schema['nickname']['rules'], 'rule'))->toBe(['required', 'max'])
        ->and($schema['name'])->not->toHaveKey('sometimes');
});

// The numbered keys of the data are counted again from 0 before Laravel looks for the field.
it('leaves out a field named 0 that has sometimes, which Laravel takes as present next to any numbered key', function () {
    $rules = ['0' => 'sometimes|required', '1' => 'sometimes|required', 'name' => 'sometimes|required'];

    expect(array_keys(schemaFor($rules)))->toBe([1, 'name'])
        ->and(array_keys(schemaFor(['0' => 'required'])))->toBe([0])
        ->and(Validator::make(['5' => 'x'], $rules)->errors()->keys())->toBe([0]);
});

it('sends a whole field to the server when Laravel may skip its rules', function () {
    $schema = schemaFor([
        'company' => 'exclude_if:type,personal|required|max:100',
        'vat' => [Rule::excludeIf(true), 'required'],
    ]);

    expect($schema['company'])->toMatchArray(['rules' => [], 'server' => true, 'depends' => ['type']])
        ->and($schema['vat'])->toMatchArray(['rules' => [], 'server' => true]);
});

// Laravel only keeps the rules of the fields it's sent, and required_unless:is_private,true reads
// whether is_private has boolean. Left out, the field takes every touched field along. What it
// wraps can also be an exclude, so the fields that read it and the keys under it are left out too.
it('leaves out a field with a rule that wraps others, since nothing here names the fields those read', function () {
    $schema = schemaFor([
        'is_private' => 'boolean',
        'company' => [Rule::when(true, ['required_unless:is_private,true']), 'string'],
        'vat' => 'required_if:company,acme|string',
        'notes' => ['string', 'max:3', Rule::when(false, ['nullable'])],
        'notes.extra' => 'string',
        'ends' => [Rule::when(true, ['after:starts'])],
        'starts' => 'date_format:d/m/Y',
        'tags' => [Rule::forEach(fn () => ['required_if:is_private,true'])],
        'alias' => [str('nullable'), 'string'],
        'code' => 'same:alias',
    ]);

    expect(array_keys($schema))->toBe(['is_private', 'starts']);
});

it('leaves out a field with an object Laravel casts to a rule string', function () {
    $schema = schemaFor([
        // The string can name another field, and nothing here says which.
        'company' => [str('required_if:type,business'), 'string'],
        'alias' => [str('nullable'), 'string', 'max:5'],
        // A collection in place of the rules reads as one such object.
        'vat' => collect(['required_if:type,business', 'string']),
        // An anonymous class is named after the rule it extends, and can cast to anything.
        'nickname' => [new class('users') extends Unique
        {
            public function __toString(): string
            {
                return 'nullable';
            }
        }, 'string', 'max:5'],
    ]);

    expect($schema)->toBe([]);
});

it('reads nullable and sometimes in array form whatever comes with them', function () {
    $schema = schemaFor(['nickname' => ['required', ['sometimes', new stdClass]], 'bio' => ['string', ['nullable', ['x']]]]);

    expect($schema['nickname'])->toMatchArray(['sometimes' => true, 'server' => false])
        ->and($schema['bio'])->toMatchArray(['nullable' => true, 'server' => false]);
});

it('leaves app subclasses of Rules\\Enum to the server', function () {
    $rule = new class(Plan::class) extends Illuminate\Validation\Rules\Enum
    {
        public function passes($attribute, $value)
        {
            return $value === 'free';
        }
    };

    expect(schemaFor(['plan' => [$rule]])['plan'])->toMatchArray(['rules' => [], 'server' => true]);
});

it('sends the enum values the rule itself accepts', function () {
    $schema = schemaFor([
        'suffix' => [Rule::enum(Suffix::class)],
        'plan' => [Rule::enum(Plan::class)->only(['free', 'pro'])],
    ]);

    // Laravel compares only() and except() with cases, so plain values match nothing.
    expect($schema['suffix']['rules'][0]['params'])->toBe(['string', 'end\\', 'say "hi"', 'plain'])
        ->and($schema['plan']['rules'][0]['params'])->toBe(['string']);
});

it('looks up Rule::enum() messages the way Laravel does', function () {
    $message = fn (array $messages) => (new SchemaBuilder(app('translator')))
        ->build(['plan' => [Rule::enum(Plan::class)]], $messages)['plan']['rules'][0]['message'];

    expect($message(['plan.'.Illuminate\Validation\Rules\Enum::class => 'Pick a real plan.']))->toBe('Pick a real plan.')
        ->and($message(['plan' => 'Pick a plan.']))->toBe('Pick a plan.')
        ->and($message(['enum' => 'Not for rule objects.']))->toBe('The selected plan is invalid.');
});

it("pauses the app's missing-key callback during the build", function () {
    $calls = 0;
    app('translator')->handleMissingKeysUsing(function (string $key) use (&$calls) {
        $calls++;

        throw new RuntimeException("Missing {$key}");
    });
    $schema = schemaFor(['name' => 'required|max:3']);

    expect($calls)->toBe(0)
        ->and(array_column($schema['name']['rules'], 'rule'))->toBe(['required', 'max'])
        ->and(fn () => app('translator')->get('missing.key'))->toThrow(RuntimeException::class, 'Missing missing.key');
});

// Laravel asks the translator for a name for every value, and the translator keeps every key it was asked for.
it("builds the message of in and not_in without looking the values up when it doesn't show them", function () {
    $translator = new class(app('translation.loader'), 'en') extends Translator
    {
        public array $asked = [];

        public function get($key, array $replace = [], $locale = null, $fallback = true)
        {
            $this->asked[] = $key;

            return parent::get($key, $replace, $locale, $fallback);
        }
    };
    $values = fn () => array_values(preg_grep('/^validation\.values\./', $translator->asked));
    $builder = new SchemaBuilder($translator);

    $schema = $builder->build(['plan' => 'in:free,pro', 'role' => 'not_in:admin']);

    expect($schema['plan']['rules'][0]['message'])->toBe('The selected plan is invalid.')
        ->and($schema['role']['rules'][0]['message'])->toBe('The selected role is invalid.')
        ->and($values())->toBe([]);

    $shown = $builder->build(['plan' => 'in:free,pro'], ['plan.in' => 'Pick one of :values.']);
    $builder->build(['role' => 'not_in:admin'], ['role.not_in' => 'Not one of :VALUES.']);

    expect($shown['plan']['rules'][0]['message'])->toBe('Pick one of free, pro.')
        ->and($values())->toBe(['validation.values.plan.free', 'validation.values.plan.pro', 'validation.values.role.admin']);
});

it('leaves lists and enums of more than 1,000 values to the server', function () {
    $cases = implode(' ', array_map(fn (int $i) => "case C{$i} = {$i};", range(0, 1000)));
    eval("enum ManyCases: int { {$cases} }");
    $schema = schemaFor([
        'kept' => 'in:'.implode(',', range(1, 1000)),
        'longer' => 'in:'.implode(',', range(1, 1001)),
        'long' => 'not_in:'.implode(',', range(1, 1001)),
        'enum' => [Rule::enum('ManyCases')],
    ]);

    expect($schema['kept']['rules'][0]['params'])->toHaveCount(1000)
        ->and($schema['longer'])->toMatchArray(['rules' => [], 'server' => true])
        ->and($schema['long'])->toMatchArray(['rules' => [], 'server' => true])
        ->and($schema['enum'])->toMatchArray(['rules' => [], 'server' => true]);
});

it('leaves the string form of enum to the server', function () {
    expect(schemaFor(['status' => 'enum:string,a,b'])['status'])->toMatchArray(['rules' => [], 'server' => true]);
});

it('leaves array-style rules with non-string parameters to the server', function () {
    $schema = schemaFor(['a' => [['in', 1, 2]], 'b' => [['not_in', true]], 'c' => [['in', '1', '2']]]);

    expect($schema['a'])->toMatchArray(['rules' => [], 'server' => true])
        ->and($schema['b'])->toMatchArray(['rules' => [], 'server' => true])
        ->and($schema['c']['rules'][0])->toMatchArray(['rule' => 'in', 'params' => ['1', '2']]);
});

it('leaves rule objects with array parameters to the server', function () {
    $rule = new class implements ParameterizedRule
    {
        public function toArray(): array
        {
            return ['in', 'a', ['b']];
        }

        public function __toString(): string
        {
            return 'in:a';
        }
    };
    $schema = schemaFor(['tags' => ['list', $rule], 'code' => ['string', $rule]]);

    expect($schema['tags'])->toMatchArray(['rules' => [], 'server' => true])
        ->and(array_column($schema['code']['rules'], 'rule'))->toBe(['string'])
        ->and($schema['code']['server'])->toBeTrue();
})->skip(! interface_exists(ParameterizedRule::class), 'Laravel releases with ParameterizedRule');

it('reads Rule::string()', function () {
    expect(array_column(schemaFor(['name' => [Rule::string()->max(20)]])['name']['rules'], 'rule'))->toBe(['string', 'max']);
})->skip(! method_exists(Rule::class, 'string'), 'Laravel 12.55 and later');

it('reads the rule objects Laravel 13 added', function () {
    $schema = schemaFor([
        'code' => [Rule::regex('/^[A-Z]+$/')],
        'password' => ['required', Rule::confirmed()],
        'phone' => [Rule::requiredWith('email')],
    ]);

    expect($schema['code']['rules'][0])->toMatchArray(['rule' => 'regex', 'params' => ['^[A-Z]+$', '', '1']])
        ->and($schema['password']['rules'][1])->toMatchArray(['rule' => 'confirmed', 'params' => ['password_confirmation']])
        ->and($schema['phone'])->toMatchArray(['server' => true, 'depends' => ['email']]);
})->skip(! class_exists(Regex::class), 'Laravel 13 only');
