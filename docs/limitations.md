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
- Forms that send to the same method and URL, with the same `headers` in their
  config, share their rules and remembered answers. A check from one cancels
  the other's pending check, as in plain Precognition, unless their config
  gives each a `fingerprint` of its own. The browser can't see fingerprints
  from `fingerprintRequestsUsing()`, so forms that only differ by those still
  cancel each other's checks. A check with a `signal` of its own or with
  `fingerprint: null` is left alone, so its answer can arrive after a newer
  check's and show until the next check.
- Headers set outside a check's config, like axios defaults, aren't seen. When
  one that your rules depend on changes, like a tenant's id, call
  `forgetPrecognitionPlus()`. A header in the config that's different every
  time, like a request id, makes every check fetch the rules.
- A base URL set outside a check's config, like with `client.withBaseURL()`,
  isn't seen either. Forms are told apart by their URL as the page resolves
  it, so the same path on two hosts shares its rules and remembered answers.
  When the base URL changes, like to another tenant's host, call
  `forgetPrecognitionPlus()`.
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
- When `rules()`, `messages()` or `attributes()` read the input, like
  `$this->input('type') === 'business'`, the browser has the rules for the
  input of the request that fetched them. When a field fails by such rules, it
  fetches them again and shows what the server answers, so while a field of
  that form fails, every check is a request. A field that passes by them shows
  no error, even when the rules have changed since, until the submit or
  until the rules are fetched again. Use rules like `required_if` instead to
  have the browser follow the other field. `$this->user` counts as reading the
  input too, since Laravel looks there before the route, while
  `$this->route('user')` doesn't. Before PHP 8.4, what's read with
  `$this->post()`, `$this->get()` or `$this->request` goes unnoticed, and so
  does `getContent()` on any PHP, so read it with `input()`.
- A value from the input passed to a rule like
  `Rule::unique('users')->where('team_id', $this->team_id)` keeps a pass like
  any other, so a field that passed can go on showing no error after that
  value changes. Use a closure instead.
- Rules chosen from saved data, like a value an earlier step stored,
  are kept until an Inertia visit, so call `forgetPrecognitionPlus()` after
  that save. Polls and partial reloads keep them too, so when a poll brings new
  choices, like the members a `Rule::in()` list is built from, call it in the
  poll's `onFinish`.
- A rule parameter built from the clock, like `'max:'.date('Y')`, keeps its
  value until the form fetches its rules again, after an Inertia visit or a
  submit. A date comparison only trusts a pass, so in a form left open past
  midnight the most it can do is let through a date that the submit turns away.
- A FormRequest gets no rules if it overrides a method that changes its input
  or validation, like `prepareForValidation()`, `validationData()` or `all()`,
  or if it has `validator()`, `withValidator()`, `after()` or
  `$stopOnFirstFailure`, or fails on unknown fields, with Laravel 13's
  `#[FailOnUnknownFields]` or `FormRequest::failOnUnknownFields()`. It gets
  none either when `authorize()` or `rules()` changes the input, like with
  `merge()`. A change in `authorize()` is only noticed when it makes a
  difference to the request that asks for the rules, so make it in
  `prepareForValidation()`. Overriding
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
- The browser cleans text the way `TrimStrings` and
  `ConvertEmptyStringsToNull` do by default. A field they treat some other way
  goes to the server every time, like one named in `TrimStrings::except()`, or
  nearly every field when the app has turned either of them off or runs
  `TrimStrings` after `ConvertEmptyStringsToNull`.
- The browser assumes PHP's 8 MB `post_max_size` and laravel-precognition's own
  HTTP client. It doesn't know about middleware of your own that changes the
  input, or client settings like axios interceptors, `withSerializer()` and
  `useHttpClient()`.
- The server only watches a form's input while it builds the rules when the
  request is JSON, which is all laravel-precognition's own client sends. A
  client or serializer of your own that asks for the rules some other way,
  like form-encoded, gets them even when `rules()` reads the input or changes
  it with `merge()`, so the browser can turn away a value Laravel takes.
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
- Every request with `Precognition-Rules: 2` builds the rules, which runs
  `rules()`, `messages()` and `attributes()` a second time, queries included. So
  rate limit precognitive requests like any others.

## Troubleshooting

A form's first precognitive request should carry `Precognition-Rules: 2`,
and its response the same header and a `rules` object.

| What you see | What to check |
|---|---|
| No `Precognition-Rules` header | `setupPrecognitionPlus()` runs before the app starts, and `npm ls laravel-precognition` lists one copy. Requests that work as plain Precognition never send it. |
| `Precognition-Rules: true` instead of `2` | The npm package is older than the Composer one. Update both. |
| The header, but no `rules` | The route uses `HandlePrecognitiveRequests` and a FormRequest, `PRECOGNITION_PLUS_ENABLED` isn't `false`, and none of the limitations above turns its rules off. Errors while building them go to your log. |
| A `403`, a redirect or a `500` | Only `204` and `422` responses get rules, so fix what Laravel returned first. |
| A CORS error for a form's first request, or rules the browser ignores, on another origin | The form works as plain Precognition. To get its rules, add `Precognition-Rules` to `allowed_headers` and `exposed_headers` in `config/cors.php`. |
| A field always goes to the server | See [the rules](rules.md) for what always goes to the server. |

Report a problem on
[GitHub](https://github.com/codenyra/precognition-plus/issues), with the
FormRequest's rules and the request and response from the Network tab.
