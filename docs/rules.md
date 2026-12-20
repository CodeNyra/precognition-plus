# Rules

These rules run in the browser, and [you can add your own](custom-rules.md).
Every other rule, like `unique`, `exists`, `array` or a closure, runs
on the server. A field with both kinds is checked in the browser first, and
only sent to the server once its browser rules pass.

| Rule | Notes |
|---|---|
| `accepted`, `declined` | Also checked on an empty field. |
| `alpha`, `alpha_dash`, `alpha_num` | ASCII text, or any text with `:ascii`. |
| `bail`, `nullable`, `sometimes` | |
| `between`, `min`, `max`, `size` | Characters for text, the value for a numeric field, items for a list. Not for files. |
| `boolean` | Also `boolean:strict`. |
| `integer`, `numeric`, `string` | Without `:strict`. |
| `confirmed` | Compares with `<field>_confirmation`, or the field it names. |
| `date`, `date_format` | Dates written as `YYYY-MM-DD`. `date_format` only when one of its formats is `Y-m-d`. |
| `after`, `after_or_equal`, `before`, `before_or_equal`, `date_equals` | Against a date written as `YYYY-MM-DD`, see below. |
| `decimal`, `digits`, `digits_between`, `min_digits`, `max_digits` | |
| `email` | Plain `email` and `email:rfc`, for plain addresses. |
| `enum` | `Rule::enum()` with a backed enum of up to 1,000 cases. |
| `in`, `not_in` | Also `Rule::in()` and `Rule::notIn()`, with up to 1,000 values. |
| `lowercase`, `uppercase` | ASCII text. |
| `regex`, `not_regex` | Patterns PHP and JavaScript read the same way, see below. |
| `required` | |
| `starts_with`, `ends_with`, `doesnt_start_with`, `doesnt_end_with` | Text. |
| `ulid`, `uuid` | `uuid` without a version. |

Whenever the browser can't be sure it would answer like Laravel, it asks the
server. That covers `true` or a list in a text rule, a fraction sent as a
number rather than a string, a number with an exponent, text over 100,000
characters, and a failing value that a rule running after it might throw on.

A field that goes to the server on its own, like one with `unique`, isn't sent
again whenever it holds the value the server last passed. A value the server
failed is sent again with every check, since that answer can go stale. A field
whose rules read another field, like `required_if:is_company,true`, sends the
whole check to the server instead, with every touched field, as plain
Precognition does. Laravel only keeps the rules of the fields it's sent, and
it reads whether `is_company` has `boolean` to tell if a `'1'` counts as
`true`. The same goes for a field the browser has no rules for, and for a
field with a rule that wraps others, like `Rule::when()`, `Rule::forEach()` or
`str('required_if:type,business')`, since the browser can't tell which fields
those read.

## What always goes to the server

- fields written with `*`, and any field under a top-level name that has a `*`
  key, like `items.note` next to `items.*.sku`;
- any field under a top-level name with a rule that may skip, like
  `exclude_if`, `Rule::when()` or an object Laravel casts to a rule string,
  like `str('nullable')`, and any field whose rules read one of those;
- date comparisons against another field, like `before:end_date`, or against
  a date not written as `YYYY-MM-DD`, like `after:today` or `after:now`, and
  all date comparisons in a field whose `date_format` isn't `Y-m-d`;
- rules whose message shows the value with `:input`, and rules with your own
  replacer or check from `Validator::replacer()` or `Validator::extend()`;
- fields with an escaped dot in their name, like `a\.b`, and fields that
  aren't in the FormRequest.

## Regular expressions

A `regex` or `not_regex` runs in the browser when PHP and JavaScript read it
the same way. That means printable ASCII with no flags, or any of `i`, `s` and
`u`, made of characters, escapes like `\d`, `\w` and `\s`, classes, groups,
lookaheads, anchors and quantifiers, with no repeated group like `(ab)+`. A
pattern with `i` stays on the server while PHP runs under a locale with
Turkish casing, like `tr_TR.UTF-8` from `setlocale()`, where its `i` no longer
matches `I` with `i`.

With `u`, a pattern can also use the general categories, like `\p{L}` or
`[\p{L}\p{M}'-]`, and negated ones like `\P{N}` inside a class, but not
scripts like `\p{Latin}`, the one-letter form `\pL`, or the case categories
`Lu`, `Ll` and `Lt` together with `i`. It can only escape the characters regex
syntax uses, `/`, and `-` inside a class, since JavaScript throws on escapes
like `\-` or `\#` elsewhere. A negated category outside a class stays on the
server, since PHP misreads patterns like `\P{L}+\P{N}`, and so does `\p{Pc}`,
since PHP misreads `\w+\p{Pc}`.

Some versions of PCRE2, the regex library PHP uses, miss matches that
JavaScript finds. They go wrong while searching for where a match can start,
which PCRE2 skips when it anchors a pattern. So a pattern that starts with `^`
and has no `|` outside a group runs in the browser, and any other pattern stays
on the server when it has a lookahead, a `|` or a counted repeat like `{2}`.

The browser has no time limit on a regex, so the more a pattern can backtrack,
the shorter the text it checks. Each quantifier, alternation or lookahead
counts one, and a pattern that doesn't start with `^`, or has a `|`, counts
one more. Longer
text goes to the server, and so do patterns that count 9 or more. Browsers run
text beyond ASCII about twelve times slower, so it gets the limit of the next
count, and from a count of 7 it goes to the server.

| Count | Longest text checked | Longest `not_regex` failure trusted |
|---|---|---|
| 0 or 1 | 100,000 characters | 100,000 |
| 2 | 25,000 | 1,411 |
| 3 | 1,250 | 178 |
| 4 | 290 | 66 |
| 5 | 125 | 37 |
| 6 | 72 | 25 |
| 7 | 50 | 19 |
| 8 | 38 | 15 |

So `^\d+$` counts 1, `^(?:jpg|png|gif)$` counts 3, a full name pattern like
`^[\p{L}\p{M}'-]{2,} +[\p{L}\p{M}'-]{2,}[\p{L}\p{M} '-]*$` counts 4, and a
password pattern like `^(?=.*[a-z])(?=.*\d).{8,}$` counts 5. The limits keep
the slowest pattern of each count to about three seconds on a recent laptop,
as long as little follows its repeats. The browser tries what follows them
again at every step, so each group or run of plain characters there adds to
the time. A pattern that counts 4 took about twenty seconds with sixteen
groups after its repeats, and up to fifteen with a run of forty plain
characters.
The browser stays quick when repeats don't overlap, like in the name pattern.

PHP gives up on a pattern after `pcre.backtrack_limit` steps, a million by
default, which these limits assume. Laravel then fails `regex` but passes
`not_regex`, so a `not_regex` failure on longer text than the last column goes
to the server. A `regex` pass on such text can still fail on submit. With
`pcre.jit` off, PHP also counts each group it enters, so for the last column
each `(` in the pattern counts one more.

A value with a `\r` or a trailing line break goes to the server. So does one
with characters beyond ASCII, unless the pattern has `u`. Even with `u`, PHP's
`\d`, `\w` and `\b` and their capitals take digits and letters from any
script, while JavaScript's only take ASCII ones, so such a value still goes to
the server when the pattern uses them. It also goes when it holds U+0085,
U+180E, U+FEFF, U+2028 or U+2029, which PHP's `\s` and `.` read differently.
Otherwise the browser checks it, but PHP's Unicode tables can be older or
newer than the browser's, so it only trusts a pass and asks the server about a
failure. That way it never turns away a value Laravel accepts, though in rare
cases, like a letter added in a recent Unicode version, it lets through one
that Laravel turns away on submit.

## Dates

A comparison against a date written as `YYYY-MM-DD`, like `after:2031-02-03`,
runs in the browser for values written the same way. Laravel reads both alike,
so the browser compares them as text. A date your rules build from the clock,
like `now()->subYears(18)->format('Y-m-d')` or
`Rule::date()->beforeOrEqual(today()->subYears(18))`, is written that way too.
Any other way of writing the value, like `2031-02-03 10:00`, goes to the
server, and so does a comparison against a date written any other way, like
`today`, `tomorrow` or `2031-02-03 00:00:00`.

A date built from the clock is only right until midnight in the app's
timezone, so a minute before then the browser fetches the rules again. In that
last minute the comparison stays on the server and every check fetches the
rules, so the next day's date comes with the first check after midnight. So
build the date in the app's timezone. One from another zone, like
`now($user->timezone)`, moves on at another midnight, so write it with the
start of the day, like `->startOfDay()->toDateTimeString()`. Laravel compares
against that as against the date alone, and the field asks the server with
every check. Rules fetched shortly before the clocks go back, within two hours
in most zones, keep the comparison on the server too, and so do rules fetched
on a day when the clocks change around midnight in a way that hides when the
date does, like the night they go back in Havana. A day the clocks skipped,
like 2011-12-30 in Apia, stays on the server with the day after it, since
Laravel reads it as the next day.

A date computed in `rules()` can also change for other reasons, so the browser
only trusts a pass and leaves a failing date to the server. A comparison
against a date that stays on the server, like `after:today` or `after:now`,
makes the field ask the server every time, since its answer can change without
the value changing. So does one against another field, like `before:end_date`.

## Messages

Messages are built on the server from your translations, `messages()` and
`attributes()`, so each one is exactly what Laravel would show for that rule.
They're built with the input of the request that fetched the rules, so a
message that reads the input keeps the values from that request until the
form fetches its rules again.

## What the browser sees

Anyone past a FormRequest's `authorize()` gets each field's name and size type,
like `numeric` or `file`, whether it's nullable, has `sometimes` or has server
rules, its browser rules with their parameters and messages, the names of the
fields its server rules read, whether the server's answer can be reused, and
how many seconds its date rules last. Server rules and their parameters aren't
sent, and neither are the rules of fields named in `#[ServerOnly]`.
