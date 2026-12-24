# Your own rules

Precognition Plus runs [a list of Laravel's rules](rules.md) in the browser,
and you can add to that list the same way the package adds its own. Each rule
has two halves under one name. A PHP class says when the rule can go to the
browser, and you list it in `config/precognition-plus.php`. A JavaScript check
answers the way the rule does, and you list it where you call
`setupPrecognitionPlus()`. Laravel still runs the rule on the server when the
form is submitted.

You can add three kinds of rules:

- one of Laravel's rules that Precognition Plus doesn't run yet, like `hex_color`;
- a named rule of your own, from `Validator::extend()`;
- a rule class of your own, from `php artisan make:rule`.

Each section below builds the same rule, a hex color like `#ff0000`, one of
these three ways. Pick the one that fits your app, since each stands on its
own.

## Setting up

Publish the config file once.

```bash
php artisan vendor:publish --tag=precognition-plus-config
```

Keep the browser halves together, the way the package does, with one file per
rule and a list that imports them.

```
resources/js/
├── app.ts
├── browser_rules.ts
└── rules/
```

```ts
// resources/js/app.ts
import { setupPrecognitionPlus } from 'precognition-plus'
import { browserRules } from './browser_rules'

setupPrecognitionPlus({ rules: browserRules })
```

## One of Laravel's rules

Say your forms use Laravel's `hex_color`.

```php
'background' => ['required', 'hex_color'],
```

The rule takes no parameters, so it can always go to the browser as it is, and
`BrowserRule` itself is its PHP half.

```php
// config/precognition-plus.php
'rules' => [
    'hex_color' => CodeNyra\PrecognitionPlus\BrowserRule::class,
],
```

The browser half uses Laravel's own pattern. PHP's `$` also lets one trailing
line break through, so the check allows it too. Anything that isn't text goes
to the server.

```ts
// resources/js/rules/hex_color.ts
import { askServer, type RuleValidator } from 'precognition-plus'

export const hex_color: RuleValidator = (value) =>
  typeof value === 'string'
    ? /^#(?:(?:[0-9a-f]{3}){1,2}|(?:[0-9a-f]{4}){1,2})\n?$/i.test(value)
    : askServer()
```

```ts
// resources/js/browser_rules.ts
import type { RuleValidators } from 'precognition-plus'
import { hex_color } from './rules/hex_color'

// The browser halves by rule name. Keep in step with config/precognition-plus.php.
export const browserRules: RuleValidators = {
  hex_color,
}
```

The browser shows Laravel's own message for `hex_color`, from your
translations.

When a Laravel rule has parameters the browser can't handle, extend
`BrowserRule` and return `null` from `parameters()` for those, the way the
package's own `Rules/Email.php` leaves `email:dns` to the server.

## A named rule of your own

Here the rule is your own, named `color`. It can't be called `hex_color`,
since Laravel would run its own rule under that name and never yours.

```php
// app/Providers/AppServiceProvider.php, in boot()
Validator::extend('color', fn (string $attribute, mixed $value) => is_string($value)
    && preg_match('/^#(?:(?:[0-9a-f]{3}){1,2}|(?:[0-9a-f]{4}){1,2})$/i', $value));
```

```php
// lang/en/validation.php
'color' => 'The :attribute field must be a color like #ff0000.',
```

```php
'background' => ['required', 'color'],
```

It always goes to the browser as it is, so `BrowserRule` itself is its PHP
half.

```php
// config/precognition-plus.php
'rules' => [
    'color' => CodeNyra\PrecognitionPlus\BrowserRule::class,
],
```

The browser half answers like the PHP one. PHP's `$` also lets one trailing
line break through, so the check allows it too.

```ts
// resources/js/rules/color.ts
import { askServer, type RuleValidator } from 'precognition-plus'

export const color: RuleValidator = (value) =>
  typeof value === 'string'
    ? /^#(?:(?:[0-9a-f]{3}){1,2}|(?:[0-9a-f]{4}){1,2})\n?$/i.test(value)
    : askServer()
```

```ts
// resources/js/browser_rules.ts
import type { RuleValidators } from 'precognition-plus'
import { color } from './rules/color'

// The browser halves by rule name. Keep in step with config/precognition-plus.php.
export const browserRules: RuleValidators = {
  color,
}
```

A named rule's parameters, like the `opaque` in `color:opaque`, reach the
check as strings in `rule.params`.

## A rule class of your own

Here the rule is a class.

```php
// app/Rules/Color.php
namespace App\Rules;

use Closure;
use Illuminate\Contracts\Validation\ValidationRule;

class Color implements ValidationRule
{
    public const MESSAGE = 'The :attribute field must be a color like #ff0000.';

    public function validate(string $attribute, mixed $value, Closure $fail): void
    {
        if (! is_string($value)
            || ! preg_match('/^#(?:(?:[0-9a-f]{3}){1,2}|(?:[0-9a-f]{4}){1,2})$/i', $value)) {
            $fail(self::MESSAGE);
        }
    }
}
```

```php
'background' => ['required', new Color],
```

Laravel only learns a rule class's messages when `validate()` calls `$fail()`,
and the class has no name for the browser to list its check under, so its PHP
half gives both. With the message in a constant, it's still written once.

```php
// app/Browser/Color.php
namespace App\Browser;

use App\Rules\Color as Rule;
use CodeNyra\PrecognitionPlus\BrowserRule;

final class Color extends BrowserRule
{
    public function name(): ?string
    {
        return 'color';
    }

    public function messages(): ?array
    {
        return [Rule::MESSAGE];
    }
}
```

Rule classes are listed by class.

```php
// config/precognition-plus.php
'rules' => [
    App\Rules\Color::class => App\Browser\Color::class,
],
```

The browser half is listed under the name `name()` gives. PHP's `$` also lets
one trailing line break through, so the check allows it too.

```ts
// resources/js/rules/color.ts
import { askServer, type RuleValidator } from 'precognition-plus'

export const color: RuleValidator = (value) =>
  typeof value === 'string'
    ? /^#(?:(?:[0-9a-f]{3}){1,2}|(?:[0-9a-f]{4}){1,2})\n?$/i.test(value)
    : askServer()
```

```ts
// resources/js/browser_rules.ts
import type { RuleValidators } from 'precognition-plus'
import { color } from './rules/color'

// The browser halves by rule name. Keep in step with config/precognition-plus.php.
export const browserRules: RuleValidators = {
  color,
}
```

### Options

When a rule class takes options, its PHP half gets the rule in its constructor
and sends them as parameters. Anything else the rule holds, like a limit it
read from config, reaches the browser the same way, as a parameter or filled
into a message. Say `new Color(alpha: false)` turns away colors
with an alpha channel, like `#ff000080`.

```php
// app/Rules/Color.php
public function __construct(public readonly bool $alpha = true) {}

// validate() also fails when $this->alpha is false and the color has 4 or 8 digits.
```

```php
// app/Browser/Color.php
use CodeNyra\PrecognitionPlus\Schema\Field;

public function __construct(private readonly Rule $rule) {}

public function parameters(array $parameters, Field $field): ?array
{
    return $this->rule->alpha ? [] : ['opaque'];
}
```

The check reads it from `rule.params`.

```ts
// resources/js/rules/color.ts
export const color: RuleValidator = (value, rule) => {
  if (typeof value !== 'string') return askServer()
  const pattern = rule.params[0] === 'opaque'
    ? /^#(?:[0-9a-f]{3}){1,2}\n?$/i
    : /^#(?:(?:[0-9a-f]{3}){1,2}|(?:[0-9a-f]{4}){1,2})\n?$/i
  return pattern.test(value)
}
```

### More than one message

A rule class that fails with different messages lists them all, by key. Say
`new Color(alpha: false)` explains why it turns away `#ff000080`.

```php
// app/Rules/Color.php
public const MESSAGES = [
    'format' => 'The :attribute field must be a color like #ff0000.',
    'alpha' => 'The :attribute field must be a color without transparency.',
];

// validate() fails with MESSAGES['alpha'] when $this->alpha is false and the color has 4 or 8 digits.
```

```php
// app/Browser/Color.php
public function messages(): ?array
{
    return Rule::MESSAGES;
}
```

Returning `false` shows the first message, and returning a key shows that one.

```ts
// resources/js/rules/color.ts
export const color: RuleValidator = (value, rule) => {
  if (typeof value !== 'string') return askServer()
  if (!/^#(?:(?:[0-9a-f]{3}){1,2}|(?:[0-9a-f]{4}){1,2})\n?$/i.test(value)) return false
  return rule.params[0] !== 'opaque' || /^#(?:[0-9a-f]{3}){1,2}\n?$/i.test(value) || 'alpha'
}
```

### Empty values

Laravel skips a rule on an empty field, unless the rule is implicit, like a
class with `public $implicit = true` or a rule from `Validator::extendImplicit()`.
Such a rule only goes to the browser when its PHP half says the check handles
empty values.

```php
public function runsOnEmpty(): bool
{
    return true;
}
```

The check then also runs for a missing field, where `value` is `undefined`, and
for an empty one, where it's `null`. Your PHP rule gets `null` for both.

## Turning off or replacing a built-in rule

An entry set to `null` keeps a built-in rule on the server.

```php
'rules' => [
    'email' => null,
],
```

An entry with a built-in rule's name replaces it, and so does a check with the
same name in `browser_rules.ts`. Your check then runs for every use of that
rule, so it has to answer exactly like Laravel.

## What a check gets

A check gets the field's value, the rule and a context.

- `value` is the value as your PHP rule gets it, so text is trimmed and an
  empty field is `null`. Like Laravel, the browser skips the rule when the
  field is missing, or empty in a `nullable` field.
- `rule.params` holds the parameters as strings, and `rule.message` the
  message `false` shows. A rule with more than one message also has
  `rule.messages`, every message by key, the first one included.
- `context.field` has the field's size type, like `numeric`, and whether it's
  nullable. `context.other(path)` reads another field, for Laravel rules that
  name one, like `same:password`, and for a rule class of yours that reads the
  data with `DataAwareRule`. It reads it as your PHP rule would, trimmed and
  with an empty field as `null`.

Return `true` when the value passes and `false` when it fails, or the key of
the message to show for a rule with more than one. When you can't be sure, return `askServer()`, and the server decides. Throwing, or returning
anything else, does the same. A check has to answer right away, so it can't
wait for a request.

## Messages

The browser shows the message Laravel would.

- A named rule's message is Laravel's for that name, from `messages()`, your
  lang files or `Validator::extend()`'s third argument. A `Validator::replacer()`
  for the rule fills it in too. It runs without the request's data, so a
  replacer that reads the data sees an empty form and can build a different
  message than Laravel. If it throws, the form gets no browser rules and the
  error is reported. Leave such a rule out of `config/precognition-plus.php`,
  so it stays on the server.
- A rule class's messages are the ones its PHP half gives, unless `messages()`
  has one under the class name or a key like `background.color`, which replaces
  them all, as in Laravel. If your rule translates its message, like
  `$fail('validation.color')->translate()`, return `__('validation.color')`.
- A rule whose message uses `:input` stays on the server, since only the
  request has the value.

## What stays on the server

The field's other browser rules still run in the browser, while these stay on
the server.

- A rule whose PHP half returns `null` from `parameters()`, and a rule class
  whose PHP half has no `name()` or `messages()`.
- Rules Laravel runs on empty fields, like `required_with`, `filled` or a rule
  class with `$implicit = true`, unless their PHP half says
  [the check handles empty values](#empty-values). `required`, `accepted` and
  `declined` always run in the browser.
- Your own rules that get the validator, from `ValidatorAwareRule`, and those
  from `Validator::extendDependent()`.
- Parameters that aren't a list of strings, and messages with `:input`.

Everything in [what always goes to the server](rules.md#what-always-goes-to-the-server)
stays there too, and a field named in `#[ServerOnly]` runs none of its rules
in the browser. Closures always run on the server.

## Answers from the server

A field with a rule that stays on the server asks the server about it. When
the field has a closure, a rule class of your own or a rule from
`Validator::extend()`, it asks every time, since the browser can't know what
your code reads. A rule class or extension you list for the browser counts
too, whenever the field goes to the server. So does one of Laravel's rule
objects that may read more than the field, like `Rule::anyOf()`, `Rule::can()`
or `Rule::requiredIf()`, `Rule::unique()` or `Rule::exists()` with a `where()`
closure, or `Password`, `Rule::email()` or `File` with rules added by
`rules()`. A field with `Rule::when()`, `Rule::forEach()` or a rule given
through `str()` also asks every time, and none of its rules run in the
browser, since [the browser can't tell which fields those read](rules.md).
Laravel's other rules, like `unique`, ask again only when the field changes.
That goes for one with your own `Validator::replacer()` too, so a replacer
that reads other fields can leave an older message showing after they
change.

When what your code says about a field only changes with the field's value,
name the field in `#[BrowserCache]` on the FormRequest. A pass is then
reused, like `unique`'s, whenever the field holds the value the server last
passed. A failure is asked again with every check.

```php
// app/Http/Requests/StoreUserRequest.php
use CodeNyra\PrecognitionPlus\BrowserCache;

#[BrowserCache('username')]
class StoreUserRequest extends FormRequest
{
    public function rules(): array
    {
        return ['username' => ['required', new UsernameAvailable]];
    }
}
```

Like `#[ServerOnly]`, it takes several names or an array, can be repeated,
works on a parent class or a trait, and covers the fields nested under a name.
A `*` matches any part of a name, dots included, so `*.city` covers
`billing.address.city` too.

Leave a field out when its code reads other fields, since its pass would
then be kept after they change. That includes the rules inside one of
Laravel's rules that the browser can't see into, like `different:email` in
`Password::min(8)->rules([...])`. Leave it out too when its code reads the
signed in user, saved data or the time, unless a pass that's kept like
`unique`'s is good enough. Rules the browser can read still count, so a field
with `same:email` or a date that stays on the server, like `after:now`, asks
every time even when it's named. When a class only compares the value with
other fields, give it a browser half instead, which reads them with
`context.other()`, and it runs in the browser.

## Keeping both halves in step

Precognition Plus checks that its own rules answer like Laravel on every
release it supports. It can't do that for yours, so test both halves with the
same values, edge cases included. The checks above let `#fff` followed by a
line break through only because PHP's `$` does.

If the halves disagree, the browser shows the wrong message, or none, while
someone types. It can't let bad data in, since submitting still runs every rule
on the server. If one half ships without the other, like the PHP half with an
old cached bundle, the browser doesn't know the rule and asks the server.

## What the browser sees

Your rules reach the browser like the built-in ones, with their names,
parameters and messages. To keep a field's rules private, name it in
`#[ServerOnly]`.
