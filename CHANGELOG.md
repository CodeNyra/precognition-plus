# Changelog

## 0.3.5 (2026-12-24)

- An app that runs `TrimStrings` after `ConvertEmptyStringsToNull` has its
  fields checked on the server. Before, the browser could turn away a text of
  only spaces that Laravel takes there.
- From PHP 8.4, a form whose rules read the input with `$this->post()`,
  `$this->get()` or `$this->request` fetches the rules again when a field
  fails in the browser, as one that reads it with `input()`. Before, such
  reads went unnoticed. On PHP 8.2 and 8.3 they still do.
- When a form's first check can't reach the server, the app's `onBefore`,
  `onStart` and `onFinish` run once, and the next check asks for the rules
  again. Before, they ran twice, and the form worked as plain Precognition
  until the next visit even after the server was back.

## 0.3.4 (2026-12-24)

- When `rules()`, `messages()` or `attributes()` read the input, like
  `$this->type === 'business'`, a field that fails in the browser fetches the
  rules again and shows the server's answer. Before, the browser kept the
  rules of the form's first request, and went on requiring a field that
  Laravel no longer required once the other value changed.
- A FormRequest that changes its input in `authorize()` or `rules()`, like with
  `merge()`, gets no rules, as one with `prepareForValidation()`. Before, the
  browser checked the input as it was typed, so it could turn away a phone
  number that `rules()` strips to its digits.
- Fields that `TrimStrings` skips go to the server, and so does nearly every field
  when the app has turned off `TrimStrings` or `ConvertEmptyStringsToNull`. Before,
  the browser trimmed them all the same, and could turn away an empty text
  that Laravel takes.
- Requests with other `headers` in their config, like a tenant's id, keep their
  own rules and remembered answers. Before, they shared them by URL.
- A check only cancels the ones with the same `fingerprint` in their config, and
  `fingerprint: null` cancels none, as in plain Precognition. Such a check
  gets its `timeout` again.
- When another origin's CORS settings don't allow the `Precognition-Rules`
  header, the first check is sent again without it and the form works as plain
  Precognition. Before, the check failed.
- Of the rule objects the browser leaves to the server, only `Rule::unique()`,
  `Rule::exists()`, `Password`, `Rule::email()` and `File` keep a pass, and only
  without closures or rules of your own in them. Any other one asks the server
  every time, which now includes `Rule::requiredIf()` with a value, like
  `Rule::requiredIf($this->type === 'business')`.
- The browser no longer fetches the rules again at midnight for date
  comparisons, and they no longer stay on the server around a clock change.
  Since only a pass is trusted there, an older date never turned away one that
  Laravel takes. A form left open past midnight can let through a date that
  Laravel turns away on submit.

## 0.3.3 (2026-12-20)

- The browser only reuses a server answer that passed. A value the server
  failed is sent again with every check of the form, since a failure can go
  stale and would then turn away a value Laravel takes. Before, a name that
  was taken and is free again went on showing as taken, and so did a field
  that `Rule::requiredIf($this->type === 'business')` no longer requires.
  While a field shows a server error, every check of the form sends that
  field.
- An error while reading Laravel's validator is reported and the form works
  as plain Precognition. Before, it could replace Laravel's response to the
  form's first check.

## 0.3.2 (2026-12-08)

Many more regex rules run in the browser, including Unicode ones like a full
name pattern with `\p{L}` and `\p{M}`, and so do `boolean:strict`, `date` and
date comparisons like `after:2031-02-03`.
[docs/rules.md](docs/rules.md#regular-expressions) says which patterns go.

- Patterns can have the `u` flag, and with it the general categories like
  `\p{L}`, inside classes too, and negated ones like `\P{N}` inside a class.
  Scripts, `\pL` and escapes that JavaScript throws on with `u` stay on the
  server. So do negated categories and `\p{Pc}` outside a class, since PHP
  misreads patterns like `\P{L}+\P{N}` and `\w+\p{Pc}`.
- With `u`, text beyond ASCII is checked in the browser. Only a pass is
  trusted, since PHP's Unicode tables can differ from the browser's, so the
  server decides a failure. Text beyond ASCII still goes to the server for a
  pattern with `\d`, `\w` or `\b` or their capitals, since PHP's take digits
  and letters from any script, and so does text with U+0085, U+180E, U+FEFF,
  U+2028 or U+2029, which PHP's `\s` and `.` read differently.
- The limit of two quantifiers or alternations and 255 characters is gone.
  Each pattern now comes with a count of its quantifiers, alternations and
  lookaheads, one more when it isn't anchored or has a `|`, and the higher it
  is the shorter the text the browser checks. Patterns that count 9 or more
  stay on the server. Text beyond ASCII, which browsers run about twelve times
  slower, gets the limit of the next count, and from 7 it goes to the server.
- A `not_regex` failure on text long enough for PHP to give up on the pattern
  goes to the server, since Laravel then passes it. Each group in the pattern
  shortens that length, since PHP counts the groups it enters when `pcre.jit`
  is off.
- Some PCRE2 versions miss matches while searching for where a match can
  start, which they skip in a pattern that starts with `^` and has no `|`
  outside a group. Any other pattern now stays on the server when it has a
  lookahead, a `|` or a counted repeat like `{2}`. 0.3.1 sent all of these to
  the browser, which could fail a `not_regex` that Laravel passes.
- A pattern with the `i` flag stays on the server while PHP runs under a
  locale with Turkish casing, like `tr_TR.UTF-8` from `setlocale()`, where its
  `i` no longer matches `I` with `i`. Before, the browser failed an `ADMIN`
  that Laravel's `not_regex:/admin/i` passes.
- `boolean:strict` runs in the browser and only takes `true` and `false`.
- `date` and `date_format:Y-m-d` run in the browser for dates written as
  `YYYY-MM-DD`. So do `after`, `after_or_equal`, `before`, `before_or_equal`
  and `date_equals` against a date written that way, like `2031-02-03` or one
  your rules build with `now()->subYears(18)->format('Y-m-d')`. Text like
  `today` stays on the server. A comparison only trusts a pass. The browser
  fetches the rules again a minute before midnight in the app's timezone, and
  with every check from then until the next day's rules arrive. Rules fetched
  shortly before the clocks go back, within two hours in most zones, keep the
  comparison on the server, and so do rules fetched on a day when the clocks
  change around midnight in a way that hides when the date does, like the
  night they go back in Havana.
  [docs/rules.md](docs/rules.md#dates) has the details.
- Fields with a closure, a rule class of your own or a rule from
  `Validator::extend()` ask the server every time instead of reusing its last
  answer. So do fields with one of Laravel's rules that holds your code or
  other rules, like `Rule::anyOf()`, `Rule::requiredIf()` with a closure,
  `Rule::can()`, or `Password` with rules added by `rules()`, and fields with
  a rule class or extension you list for the browser.
  While such a field is touched and passes its browser rules, every check of
  the form goes to the server as plain Precognition, a check of another field
  included. When what your code says about a field only changes with its
  value, like a check that a username is free, name the field in the new
  `#[BrowserCache]` attribute on the FormRequest to keep its answers cached
  like `unique`'s.
- A field with an object that Laravel casts to a rule string, like
  `str('nullable')`, goes to the server with all its rules, and asks every
  time, since the string can name another field. Before, the browser ran the
  field's other rules without it, so it could fail a `null` that `nullable`
  lets through.
- `nullable` and `sometimes` in array form are read whatever comes with them,
  like `['sometimes', $object]`. Before, the browser ran the field's other
  rules without them.
- A field with a server rule whose rules read another field, like
  `required_unless:is_private,true`, `after:start`, or `confirmed` on a
  password with a server rule like `uncompromised()`, asks the server every
  time, and sends the whole check, every touched field included, as plain
  Precognition does. While it's touched and passes its browser rules, every
  check of the form goes to the server, a check of another field included. So
  does a field with a date comparison against a date that stays on the
  server, like `after:now`, and a field the browser has no rules for, which
  now includes a field with a rule that wraps others, like `Rule::when()`,
  `Rule::forEach()` or `str('required_if:type,business')`. Laravel only keeps
  the rules of the fields it's sent, and some rules read another field's
  rules. Before, such a field was sent alone, and the answer of one like
  `required_unless` or `confirmed` was reused while the fields kept their
  values. So with `is_private` sent as `'1'`,
  `required_unless:is_private,true` asked for a field that the submit
  accepts, and `after:start` could misread a `start` with a `date_format` of
  its own.
- A check with a `*` in a name, like `validate('items.*')`, goes to the
  server as plain Precognition, since Laravel then reads the rules of every
  field the name matches. laravel-precognition keeps the names it stood for,
  like `items.0`, as touched, so the form's later checks go to the server too.
- A rule class of yours that reads other fields with `DataAwareRule` can run
  in the browser, when you list it with a browser half that reads them with
  `context.other()`. A value the browser leaves to the server still asks
  every time. Before, it always stayed on the server.
- A CI job runs the same values through Laravel's validator and the browser's
  rules, on Laravel 12.53 and 13, and fails when they disagree. Run it locally
  with `npm run parity` in `js`.
- Your own rule classes can run in the browser when Laravel runs them on empty
  fields too, like ones with `$implicit = true`, if their PHP half's new
  `runsOnEmpty()` returns `true`. The same goes for rules from
  `Validator::extendImplicit()`.
- A rule class can fail with more than one message. Its PHP half lists them by
  key in `messages()`, and the browser check returns the key of the one to
  show. `messages()` replaces `message()`, which is gone, so move your PHP
  halves over and wrap what `message()` returned in an array.
- A validation's `onSuccess` no longer runs next to its `onValidationError`
  when the server passes the fields it was sent but another field failed in
  the browser. Such a validation now resolves with what `onValidationError`
  returned, as after a 422. Before, it resolved with the server's `204`.
- When an app's own `client.determineSuccessUsing()` accepts a `200`, a form's
  first check no longer runs its success callbacks twice.
- Requests with an `X-HTTP-Method-Override` header work as plain Precognition,
  since Laravel routes them by it. Before, they shared rules and answers with
  plain POSTs to the same URL.
- Polls from `usePoll()`, partial reloads like `router.reload({ only })` and
  prefetches no longer drop a form's rules and remembered answers. Before,
  every poll made the form ask the server again.
- A form's first check, and one that goes out as plain Precognition, like one
  with a file, is now cancelled when the next check is answered in the
  browser. Before, its late answer could replace the newer one. With
  `fingerprint: null`, such a check no longer gets a `timeout` from
  laravel-precognition's fetch client, which only times out a request that
  nothing else can cancel.
- A check that brings a `signal` of its own is left to your app to cancel, as
  in laravel-precognition. Before, a newer check cancelled it once the form
  had its rules.
- A check that goes out whole drops the form's remembered answers for the
  fields it covers, which is every field when it has no list of fields or a
  name with a `*`. An older check that answers late, like one with a `signal`
  of its own, no longer has its answer remembered over a newer one's. Before,
  either could leave a name showing as free after Laravel had answered that
  someone took it.
- Answers from a 422 are only remembered when the check asked about a single
  field and the errors are all about it. With more fields, a rule of one can
  fail another by name, and the 422 can come before all their rules ran, like when
  `failedAuthorization()` throws. Before, such a failure stuck to the other
  field until its value changed, and the fields no rule reached were cached as
  passing. So was every field of a 422 without errors, like one from
  `abort(422)`, or with errors for a field the check didn't send, like a
  captcha that middleware checks first.
- When middleware, like a captcha check, turns away a form's first check with
  a 422, the next check asks for the rules again. Before, the form worked as
  plain Precognition until the next Inertia visit.
- When a form gets an empty list of rules, a field named `length` no longer
  keeps its last server answer.
- What an app's `onBefore` or `onStart` throws now reaches the app. Before,
  the callback ran a second time and the check went out as plain Precognition.
  When the browser answers the check itself, it's now thrown at the call too,
  as for a check that goes to the server. Before, it rejected the promise.
- When the browser answers a check itself, `onPrecognitionSuccess` and
  `onValidationError` run after the call has returned, as they do when the
  server answers. Before, they ran before it returned.
- A 422 the browser answers itself has a `message`, its first error. Before,
  it only had `errors`.
- A check the browser answers itself is cancelled by a newer request for its
  form that comes before its callbacks have run, as a check that went to the
  server is. It then rejects with laravel-precognition's `HttpCancelledError`
  and only runs `onFinish`. Before, its `onSuccess` could run after the newer
  check's `onValidationError`. It takes two calls in the same tick, which one
  form's own checks never make. Two forms that send to the same method and
  URL can, and the older one's check is then dropped, as with plain
  Precognition.
- A promise your `onFinish` returns is waited for, and rejects the check when
  it rejects, as in laravel-precognition. Before, every check after a form's
  first dropped it.
- A form's first check no longer rejects when your `onPrecognitionSuccess`
  returns a promise of nothing.
- A submit through Precognition drops the rules and remembered answers when it
  goes out as well as when it finishes, and so does an Inertia visit when it starts, like a
  `form.post()`. So a check made from a submit's own `onSuccess` asks the
  server again. Before, that check could reuse an answer from before the save.
- A field with `gt`, `gte`, `lt` or `lte` against a number asks the server
  every time when the form's rules have a field named exactly like that
  number, like a field `0` next to `gt:0`, since Laravel looks for that field
  first.
- A field with `sometimes` goes to the server when it's nested and holds the
  text `__missing__`, which older Laravel versions take for a missing field.
  A top-level field named `0` with `sometimes` gets no browser rules, since
  Laravel takes it as present whenever the data has a numbered key.
- Data nested 512 levels deep or more goes to the server and its answers
  aren't remembered, since PHP drops such a JSON body and Laravel validates an
  empty form.
- Building the rules no longer costs memory for every value of a long `in` or
  `not_in` list whose message doesn't show `:values`.
- While a form's data holds half an emoji, a lone surrogate that makes PHP
  drop the whole JSON body, every check goes to the server and its answers
  aren't remembered. Before, the `required` failures PHP then reports were
  cached for the other fields.
- `forgetPrecognitionPlus()` drops every form's rules and remembered answers,
  for after a save the package can't see, like a `useHttp()` submit.
- What the server sends for `regex` and `not_regex` has changed, and rules and
  fields now carry `messages`, `implicit`, `fresh` and `expires`. So the
  browser now asks for rules with `Precognition-Rules: 2`, and the server only
  sends them for that. Until you update both the Composer and npm packages,
  forms work as plain Precognition.
- A response with rules carries a `Precognition-Rules` header, and the browser
  ignores a `rules` key without it, like one your app sends itself. An app
  that validates across origins needs `Precognition-Rules` in
  `exposed_headers` in `config/cors.php`. Without it, forms work as plain
  Precognition.

## 0.3.1 (2026-11-22)

Apps can add rules of their own to the ones Precognition Plus runs in the
browser, the same way the package adds its own.
[docs/custom-rules.md](docs/custom-rules.md) walks through each kind.

- A `rules` list in `config/precognition-plus.php`, merged over the built-in
  one, takes a `BrowserRule` class for each rule, and
  `setupPrecognitionPlus({ rules })` takes their browser checks.
- It works for Laravel's rules that Precognition Plus doesn't run yet, like
  `date_format`, for named rules from `Validator::extend()`, and for rule
  classes from `make:rule`.
- Laravel's rules and named rules get Laravel's messages by name, with an
  extension's own message and replacer. A rule class's `BrowserRule` gives its
  message and the name of its check.
- An entry replaces a built-in rule of the same name, and `null` keeps one on
  the server.
- `askServer()` and the `RuleValidator`, `RuleValidators` and `RuleContext`
  types are exported for writing checks.
- The built-in rules, and what the server sends for them, haven't changed.
  Rules Laravel runs on empty fields, and an app's own rules that read other
  fields, stay on the server.

Earlier releases are described in the
[GitHub releases](https://github.com/CodeNyra/precognition-plus/releases).
