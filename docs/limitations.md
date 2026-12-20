# Limitations and troubleshooting

## Limitations

- A form's first validation waits for the server, since its response brings
  the rules.
- A value the server passed isn't sent again whenever the field holds it,
  until the server answers for another value or an Inertia visit that isn't a
  poll, a partial reload or a prefetch. So a `unique` field that passed doesn't
  see a row added meanwhile until it changes, and a submit sent some other
  way, like with `useHttp()`, can leave a stale pass. Call
  `forgetPrecognitionPlus()` after such a submit to drop every form's rules and
  passes. A value the server failed is sent again with every check of the
  form, so an error that no longer holds, like for a name that's free again,
  goes with the next check. A field that goes to the server asks it every
  time when its rules read another field, pass or not. So does one whose
  rules hold your code, like a closure,
  a rule class of your own or a rule from `Validator::extend()`, unless
  [`#[BrowserCache]`](custom-rules.md#answers-from-the-server) names it
  because that code only reads its value. While such a field is touched and passes
  its browser rules, every check of the form goes to the server as plain
  Precognition, a check of another field included.
- Forms that send to the same method and URL share their rules and remembered
  answers, and a check from one cancels the other's pending check, even when
  `fingerprintRequestsUsing()` gives them fingerprints of their own. Only a
  check with a `signal` of its own is left alone, so its answer can arrive
  after a newer check's and show until the next check. A check with
  `fingerprint: null` gets no `timeout` from laravel-precognition's fetch
  client, which only times out a request that nothing else can cancel. With
  the axios adapter the timeout still applies.
- A check with a `*` in a name, like `validate('items.*.sku')`, goes to the
  server as plain Precognition, with every touched field. laravel-precognition then
  keeps the names it stood for at that moment, like `items.0.sku`, as touched.
  So when the list had rows, every later check of that form goes to the server
  too.
- A check the browser answers while a submit is still under way shows at once,
  and the submit's answer then replaces it, although it's about older data. So
  an error for a value that was fixed meanwhile stays until the field changes
  again. Plain Precognition does the same when the two answers arrive out of
  order.
- When a rule class fails another field by name, that error only shows after
  a check that sends the class's field, and goes with the next check that
  doesn't, like one where that field fails a browser rule. When the failed
  field also fails a rule of its own, the form may show that rule's message
  where Laravel shows the class's, or the other way round.
- Rules chosen in PHP from other input, like
  `$this->input('type') === 'business'`, are learned from the first request
  only, and so are messages that `messages()` or `attributes()` build from the
  input. A value from the input passed to one of Laravel's rules, like
  `Rule::requiredIf($this->type === 'business')` or
  `unique('users')->where('team_id', $this->team_id)`, also keeps a pass like
  any other, so a field that passed can go on showing no error after that
  value changes. Use rules like `required_if`, or a closure, instead. Rules chosen from saved data, like a value an earlier step stored,
  are kept until an Inertia visit, so call `forgetPrecognitionPlus()` after
  that save. Polls and partial reloads keep them too, so when a poll brings new
  choices, like the members a `Rule::in()` list is built from, call it in the
  poll's `onFinish`.
- A rule parameter built from the clock, like `'max:'.date('Y')`, keeps its
  value until the form fetches its rules again, after an Inertia visit or a
  submit. Only date comparisons against a date written as `YYYY-MM-DD` are
  fetched again at midnight.
- A FormRequest gets no rules if it overrides a method that changes its input
  or validation, like `prepareForValidation()`, `validationData()` or `all()`,
  or if it has `validator()`, `withValidator()`, `after()` or
  `$stopOnFirstFailure`, or fails on unknown fields, with Laravel 13's
  `#[FailOnUnknownFields]` or `FormRequest::failOnUnknownFields()`. Overriding
  `messages()`, `attributes()`,
  `passedValidation()`, `failedValidation()`, `failedAuthorization()` or the
  constructor is fine. Replacing Laravel's validator factory or resolver turns
  the rules off for every form.
- A FormRequest with more than 500 fields, or with rules over 1 MB, gets no
  rules.
- GET and DELETE forms, data with a file or `FormData`, and requests with
  `params`, `data`, `url`, `baseURL`, `method`, a `Content-Type` or an
  `X-HTTP-Method-Override` header in their config work as plain Precognition.
- Half an emoji, a lone surrogate, makes PHP drop the whole JSON body, so the
  server answers for an empty form, as with plain Precognition. While the data
  holds one, every check goes to the server and no answer is remembered. The
  same goes for data nested 512 levels deep or more.
- The browser assumes Laravel's default `TrimStrings` and
  `ConvertEmptyStringsToNull`, PHP's 8 MB `post_max_size`, and
  laravel-precognition's own HTTP client. It doesn't know about middleware of
  your own that changes the input, or client settings like axios interceptors,
  `withSerializer()` and `useHttpClient()`.
- The browser checks a field's browser rules before its server rules. So when
  a browser rule fails and an earlier server rule fails too, like `unique` or a
  rule whose message uses `:input`, the browser shows its own rule's message,
  while Laravel shows the first one in the list. The field is invalid either
  way.
- If `Lang::handleMissingKeysUsing()` sets a callback that returns something
  other than the key, Laravel's messages change, but the browser shows the
  ones built without it.
- With Inertia's `withAllErrors`, a field that fails in the browser only shows
  its first message.
- The `message` of a 422 the browser answers itself is the first of its
  errors. That can be another one than Laravel's, which goes by the order of
  `rules()`, and Laravel's also counts the rest, like `(and 2 more errors)`.
  When the server fails some fields and the browser others, the `message`
  stays the server's, which is only about the fields it was sent.
- A field whose name has a comma, or characters outside ASCII, can't be
  validated on its own, since `Precognition-Validate-Only` can't carry it.
- Monitoring that watches responses sees a form's first request as a `200`
  with a body instead of a `204`.
- Every request with `Precognition-Rules: 2` builds the rules, so rate limit
  precognitive requests like any others.

## Troubleshooting

A form's first precognitive request should carry `Precognition-Rules: 2`,
and its response the same header and a `rules` object.

| What you see | What to check |
|---|---|
| No `Precognition-Rules` header | `setupPrecognitionPlus()` runs before the app starts, and `npm ls laravel-precognition` lists one copy. Requests that work as plain Precognition never send it. |
| `Precognition-Rules: true` instead of `2` | The npm package is older than the Composer one. Update both. |
| The header, but no `rules` | The route uses `HandlePrecognitiveRequests` and a FormRequest, `PRECOGNITION_PLUS_ENABLED` isn't `false`, and none of the limitations above turns its rules off. Errors while building them go to your log. |
| A `403`, a redirect or a `500` | Only `204` and `422` responses get rules, so fix what Laravel returned first. |
| A CORS error, or rules the browser ignores on another origin | Add `Precognition-Rules` to `allowed_headers` and `exposed_headers` in `config/cors.php`. |
| A field always goes to the server | See [the rules](rules.md) for what always goes to the server. |

Report a problem on
[GitHub](https://github.com/codenyra/precognition-plus/issues), with the
FormRequest's rules and the request and response from the Network tab.
