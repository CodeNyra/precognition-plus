# Precognition Plus

**Same Laravel Precognition, far fewer server requests. No changes to your FormRequests.**

![The same form filled in twice. Plain Laravel Precognition sends 6 requests to the server, and Precognition Plus sends 2.](docs/demo.gif)

Precognition Plus runs the simple rules of your FormRequests in the browser, so a Laravel Precognition form only asks the server about the fields that need it. Rules like `required`, `max`, `email`, `in` and `regex` are checked in the browser, while `unique`, `exists`, closures and the like still run on the server.

| | |
|---|---|
| Composer | `codenyra/precognition-plus` |
| npm | `precognition-plus` |
| Requires | PHP 8.2+, Laravel 12.53+ or 13, and `laravel-precognition` 2.1+ (Inertia 3 ships with it) |

## Setup

Your app should already be using [Laravel Precognition](https://laravel.com/docs/precognition). Install both packages.

```bash
composer require codenyra/precognition-plus
npm install precognition-plus
```

As soon as the Composer package is live, anyone who gets past a form's `authorize()` can read its browser rules, with the values in lists like `Rule::in()`, even before your site uses the npm package. So before you deploy, go through your forms and [keep private rules on the server](#keeping-rules-private).

Then call `setupPrecognitionPlus()` once, before your app starts.

```ts
// resources/js/app.ts
import { setupPrecognitionPlus } from 'precognition-plus'

setupPrecognitionPlus()
```

From then on, every FormRequest on a route with `HandlePrecognitiveRequests` gets browser rules. Your FormRequests, controllers and forms don't change.

## How it works

1. A form's first validation request goes to the server as usual, and the response also carries the FormRequest's browser rules, with Laravel's own messages.
2. After that, browser rules run in the browser. A field with a server rule is sent once its browser rules pass, unless the server already passed that value. When its rules read another field, or hold your own code like a closure, it sends the whole check to the server every time instead, as plain Precognition does, so while it's touched and passes its browser rules, every check of the form is a request. [`#[BrowserCache]`](docs/custom-rules.md#answers-from-the-server) lets a field reuse a pass again when its code only reads its value and none of its rules read another field. If `rules()` itself reads the input, like `$this->type === 'business'`, the browser doesn't show an error by rules that may have changed. It fetches them again, and the server answers that check.
3. Submitting still runs every rule on the server, as before.

An Inertia visit or a submit through Precognition drops the rules and remembered passes. Polls, partial reloads and prefetches keep them. After a save Precognition Plus can't see, like a `useHttp()` submit, call `forgetPrecognitionPlus()` if the rules or answers depend on what was saved.

## Keeping rules private

Anyone who gets past a form's `authorize()` can see its browser rules, parameters included, like `in` lists, enum values and patterns. To keep a field's rules on the server, name it in `#[ServerOnly]` on the FormRequest, a parent class or a trait. The field is still validated, just only on the server, and so are the fields nested under it, like `coupon.code`. A `*` matches any key, so `#[ServerOnly('*')]` keeps all of a form's rules on the server.

```php
use CodeNyra\PrecognitionPlus\ServerOnly;

#[ServerOnly('coupon')]
class CheckoutRequest extends FormRequest
{
    public function rules(): array
    {
        return [
            'coupon' => ['nullable', Rule::in(Coupon::pluck('code'))], // checked on the server
            'plan' => ['required', Rule::in(['free', 'pro'])],         // checked in the browser
        ];
    }
}
```

`rules()` runs with whatever the requester sends, so parameters built from the input can be read for any input. With `Rule::in(Member::where('team_id', $this->input('team_id'))->pluck('id'))`, anyone can send another team's id and get that team's members back, since the rules come with the response even when validation fails. Name such fields in `#[ServerOnly]` too.

Rules the browser doesn't run, like `Rule::exists()` or a closure, never leave the server anyway.

## More

Set `PRECOGNITION_PLUS_ENABLED=false` in `.env` to turn it off.

[The rules](docs/rules.md) list what runs in the browser, and [the limitations](docs/limitations.md) cover what doesn't, plus troubleshooting. [Your own rules](docs/custom-rules.md) shows how to add more, from Laravel's other rules to rule classes you write. The [live demo](https://precognition.codenyra.com) shows each kind of field, and [`demo/`](demo) runs it locally.

## Development

```bash
composer install && composer test
cd js && npm install && npm test && npm run typecheck && npm run build
```
