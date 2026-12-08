<?php

namespace CodeNyra\PrecognitionPlus\Support;

/**
 * A regex the browser can run as is, because PHP and JavaScript read it the same way.
 *
 * @internal
 */
final class JavaScriptPattern
{
    /** The escapes both engines read alike (\d, \w, \s and their capitals, \n, \r, \t, \f, and punctuation). */
    private const ESCAPE = '\\\\(?:[dDwWsSnrtf]|[^A-Za-z0-9])';

    /** A general category, like {L} or {Lu}. Scripts are left out, since JavaScript only takes them as \p{Script=Latin}. */
    private const CATEGORY = '\{(?:L[ultmo]?|M[nce]?|N[dlo]?|P[cdseifo]?|S[mcko]?|Z[slp]?)\}';

    /**
     * The same with the u flag, where JavaScript only lets syntax characters and / be escaped, and
     * both engines know the general categories, like \p{L}. A negated one like \P{N} is only read
     * alike inside a class, since PCRE makes a repeated \P{…} possessive before another \P{…} or \D.
     * So is \p{Pc}, since PCRE makes a repeated \w possessive before it and the other way around,
     * though \w matches _. It does the same with \w and \p{M}, which only matters beyond ASCII,
     * where the browser leaves patterns with \w to the server.
     */
    private const UNICODE_ESCAPE = '\\\\(?:[dDwWsSnrtf]|[\^$\\\\.*+?()[\]{}|\/]|p(?!\{Pc\})'.self::CATEGORY.')';

    /** The highest cost the browser takes. Keep in step with REGEX_LIMITS and PHP_LIMITS in js/src/core/rule_helpers.ts. */
    private const MAX_COST = 8;

    /**
     * The RegExp source, flags (i, s and u) and cost, or null when the server has to check the pattern.
     *
     * @return array{string, string, string}|null
     */
    public static function from(string $pattern): ?array
    {
        $delimiter = $pattern[0] ?? '';

        if ($delimiter === '' || ctype_alnum($delimiter) || $delimiter === '\\' || ctype_space($delimiter) || ! self::compiles($pattern)) {
            return null;
        }

        $closing = ['(' => ')', '{' => '}', '[' => ']', '<' => '>'][$delimiter] ?? $delimiter;
        $end = strrpos($pattern, $closing);

        if ($end === false || $end === 0) {
            return null;
        }

        $body = substr($pattern, 1, $end - 1);
        $flags = substr($pattern, $end + 1);

        // JavaScript throws on a repeated flag. With i, it also lets \p{Lu} match lowercase letters, and PHP doesn't.
        // And under a locale with Turkish casing, PHP's i no longer matches I with i.
        if (strspn($flags, 'isu') !== strlen($flags) || strlen(count_chars($flags, 3)) !== strlen($flags)
            || (str_contains($flags, 'i') && (preg_match('/\\\\[pP]\{L[ult]\}/', $body) || ! preg_match('/^iI$/i', 'Ii')))) {
            return null;
        }

        $cost = self::cost($body, str_contains($flags, 'u'));

        return $cost === null || $cost > self::MAX_COST ? null : [$body, $flags, (string) $cost];
    }

    /** Whether PHP compiles the pattern, without letting its warning reach the app's error handler. */
    private static function compiles(string $pattern): bool
    {
        set_error_handler(fn () => true);

        try {
            return preg_match($pattern, '') !== false;
        } finally {
            restore_error_handler();
        }
    }

    /**
     * How slow the pattern can get, or null unless it's printable ASCII made of the tokens both
     * engines read alike, with no repeated group. Each quantifier, alternation or lookahead adds
     * one, since JavaScript runs a lookahead again each time it backtracks to it, and so does a
     * pattern that isn't anchored at the start or has a |, since JavaScript tries it from every
     * position. The browser checks shorter text the higher this is, because overlapping
     * repeats can take JavaScript seconds where PHP stops at pcre.backtrack_limit.
     *
     * It's also null when PCRE2 can miss a match. Unless it anchors a pattern, which it does when
     * the pattern starts with ^ and has no | outside a group, PCRE2 first searches for where a
     * match can start. Some versions get that wrong with a lookahead, like (?=a)\S*a on a, with an
     * alternation, like (?:ab|a)b*b on ab, or with a counted repeat, like x?a[bc]{0,2} on a.
     */
    private static function cost(string $body, bool $unicode): ?int
    {
        if (preg_match('/[^\x20-\x7E]/', $body)) {
            return null;
        }

        $token = self::token($unicode);
        $cost = 0;
        $alternates = false;
        $outerAlternates = false;
        $lookahead = false;
        $counted = false;
        $groups = [];

        for ($i = 0, $length = strlen($body); $i < $length; $i += strlen($match[0])) {
            if (! preg_match($token, $body, $match, 0, $i)) {
                return null;
            }

            if ($match[0][0] === '(') {
                $groups[] = $match[0];
                $lookahead = $lookahead || in_array($match[0], ['(?=', '(?!'], true);
            } elseif ($match[0] === ')' && in_array(array_pop($groups), ['(?=', '(?!'], true) && $unicode && ($body[$i + 1] ?? '') === '?') {
                // With the u flag, JavaScript throws on an optional lookahead.
                return null;
            }

            $cost += preg_match('/^(?:[*+?|]|\{\d+,|\(\?[=!])/', $match[0]);
            $alternates = $alternates || $match[0] === '|';
            $outerAlternates = $outerAlternates || ($match[0] === '|' && $groups === []);
            $counted = $counted || $match[0][0] === '{';
        }

        if ((! str_starts_with($body, '^') || $outerAlternates) && ($lookahead || $alternates || $counted)) {
            return null;
        }

        return $cost + (str_starts_with($body, '^') && ! $alternates ? 0 : 1);
    }

    /** One token both engines read alike, like an escape, a class, a group, an anchor or a quantifier. */
    private static function token(bool $unicode): string
    {
        $escape = $unicode ? self::UNICODE_ESCAPE : self::ESCAPE;
        $inClass = $unicode ? self::UNICODE_ESCAPE.'|\\\\[pP]'.self::CATEGORY.'|\\\\-' : self::ESCAPE;

        // A ( followed by * starts a verb like (*FAIL), which only PCRE knows.
        return '/\G(?:'.$escape.'|\\\\[bB]|\[(?!\^?\])(?:'.$inClass.'|[^\\\\\[\]])*\]'
            .'|\(\?[:=!]|\((?![?*])|\)(?![*+{])|[|^$.]|[*+?]\??(?!\+)|\{\d+(?:,\d*)?\}\??(?!\+)|[^\\\\\[\](){}*+?|^$.])/';
    }
}
