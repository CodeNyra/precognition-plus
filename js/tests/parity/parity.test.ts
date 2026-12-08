// Runs each group of values through Laravel's validator and through the browser's rules. A value
// listed under browser has to be decided in the browser, the way Laravel decides it, and one listed
// under server has to go to the server. It needs PHP and the Composer dependencies, so it only runs
// with PARITY set, the way `npm run parity` runs it.
import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { browserRules } from '../../src/browser_rules'
import { checkField } from '../../src/core/engine'
import type { ValidationSchema } from '../../src/core/types'

type Group = { rules: string[]; browser: unknown[]; server?: unknown[] }

const NAME = "regex:/^[\\p{L}\\p{M}'-]{2,} +[\\p{L}\\p{M}'-]{2,}[\\p{L}\\p{M} '-]*$/u"

// The longest text the browser checks for each cost, with 100,000 standing in for no limit.
const LIMITS = [100_000, 100_000, 25_000, 1_250, 290, 125, 72, 50, 38]

const groups: Group[] = [
  {
    rules: ['required', NAME],
    browser: [
      // Accented and combining-mark names, other scripts, and a mix of scripts.
      'José Núñez',
      "Zoë O'Brien",
      'Jean-Luc Picard',
      'émile Zola',
      'Ångström Ås',
      'Иван Петров',
      'محمد علي',
      'Αλέξης Τσίπρας',
      'Ivan Иванов',
      // Both sides trim the ends before checking.
      'John  Doe',
      ' John Doe',
      'John Doe ',
      'John Doe\n',
      'John\tDoe',
      // Too short, or with characters outside the classes.
      '',
      'a',
      'ab',
      'ab c',
      'a bc',
      'ab cd',
      'John Doe2',
      'John_Doe',
      'J. Doe',
    ],
    // Failures beyond ASCII, and a name longer than a pattern of this cost is checked for.
    server: ['李 小龙', 'John 😀Doe', 'John Doe', 'Ivan Иванов1', `${'a'.repeat(200)} ${'b'.repeat(90)}`],
  },
  ...LIMITS.map(
    (limit, cost): Group => ({
      rules: [`regex:/^${'a*'.repeat(cost)}$/`],
      browser: ['a'.repeat(limit), 'b'],
      server: cost > 1 ? ['a'.repeat(limit + 1)] : [],
    }),
  ),
  { rules: [`regex:/^${'a*'.repeat(9)}$/`], browser: [], server: ['a'] },
  { rules: ['regex:/a*b/'], browser: ['xab', 'x', 'a'.repeat(25_000)], server: ['a'.repeat(25_001)] },
  // Text beyond ASCII gets the next cost's limit, and from cost 7 it goes to the server.
  { rules: ['regex:/^\\p{L}*\\p{L}*$/u'], browser: ['a'.repeat(25_000), 'é'.repeat(1_250)], server: ['é'.repeat(1_251)] },
  { rules: [`regex:/^${'\\p{L}*'.repeat(7)}$/u`], browser: ['a'.repeat(50)], server: ['é'] },
  // PHP gives up on longer text for a slow pattern, and Laravel then passes not_regex.
  { rules: [`not_regex:/${'\\d*'.repeat(7)}[02-9x]/`], browser: ['y'.repeat(38), `${'1'.repeat(13)}yx`], server: [`${'1'.repeat(14)}yx`, `${'1'.repeat(26)}yx`] },
  // With pcre.jit off, PHP also counts each group it enters, and gives up sooner.
  { rules: [`not_regex:/${'\\d*()()()()()()'.repeat(7)}[02-9x]/`], browser: ['y'.repeat(38)], server: [`${'1'.repeat(14)}yx`] },
  // With the u flag PHP's \w takes any letter, and JavaScript's only ASCII ones.
  { rules: ['regex:/^\\w+$/u'], browser: ['abc', 'a-b'], server: ['é'] },
  { rules: ['not_regex:/\\p{N}/u'], browser: ['abc', 'ab1', 'é'], server: ['é1'] },
  // So do its \d and \b, and its \s takes U+0085 and U+180E.
  { rules: ['not_regex:/\\d/u'], browser: ['abc', 'abc3'], server: ['é', 'abc٣'] },
  { rules: ['regex:/\\bcat/u'], browser: ['a cat', 'acat'], server: ['écat'] },
  { rules: ['not_regex:/\\s/u'], browser: ['ab', 'a b', 'é'], server: ['a\u0085b', 'a\u180Eb'] },
  { rules: ['regex:/^\\p{Lu}+$/iu'], browser: [], server: ['ABC'] },
  // PHP makes a repeated \P{…} possessive before another \P{…} or \D, so only the class forms run here.
  { rules: ['not_regex:/\\P{L}+\\P{N}/u'], browser: [], server: ['--', '+!', 'a-b'] },
  { rules: ['not_regex:/\\P{Lu}+\\D/u'], browser: [], server: ['ab'] },
  { rules: ['not_regex:/[\\P{L}]+[\\P{N}]/u'], browser: ['--', '+!', 'ab', '12'] },
  { rules: ['not_regex:/[\\P{Lu}]+\\D/u'], browser: ['ab', 'AB'] },
  // It does the same with a repeated \w and \p{Pc} either way round, though \w matches _.
  { rules: ['regex:/^\\w+\\p{Pc}\\w+$/u'], browser: [], server: ['snake_case', 'ab'] },
  { rules: ['regex:/^\\p{Pc}+\\w$/u'], browser: [], server: ['__'] },
  { rules: ['regex:/^\\w+[\\p{Pc}]\\w+$/u'], browser: ['snake_case', '__a', 'a_', 'ab'] },
  { rules: ['regex:/^[\\p{Pc}]+\\w$/u'], browser: ['__', '_a', 'a'] },
  { rules: ['regex:/^a(*FAIL)|^b$/'], browser: [], server: ['a', 'b'] },
  // Some PCRE2 versions miss matches of a pattern they don't anchor, like the first of these on a,
  // the second on ab and the third on a.
  { rules: ['not_regex:/(?=a)\\S*a/'], browser: [], server: ['a', 'b'] },
  { rules: ['not_regex:/(?:ab|a)b*b/'], browser: [], server: ['ab', 'b'] },
  { rules: ['not_regex:/x?a[bc]{0,2}/'], browser: [], server: ['a', 'b'] },
  // PCRE2 only goes wrong searching for where a match can start, which it skips when it anchors a
  // pattern, so the anchored ones run in the browser.
  { rules: ['not_regex:/^(?=a)\\S*a/'], browser: ['a', 'ab', 'ba', 'b'] },
  { rules: ['not_regex:/^(?:(?=a)\\S*a|b)/'], browser: ['a', 'b', 'ba', 'c'] },
  { rules: ['not_regex:/^(?:ab|a)b*b/'], browser: ['ab', 'abb', 'b', 'xab'] },
  { rules: ['not_regex:/^x?a[bc]{0,2}/'], browser: ['a', 'ab', 'xa', 'ya'] },
  { rules: ['boolean:strict'], browser: [true, false, 1, 0, '1', '0', 'true', null, ''] },
  { rules: ['boolean'], browser: [true, false, 1, 0, '1', '0', 'true', null, ''] },
  // laravel.php sets today to 2026-12-02.
  { rules: ['date'], browser: ['2024-02-29', '0001-01-01', ' 2031-02-03 '], server: ['', '2023-02-29', '0000-01-01', '2024-1-05', 'next monday', '2024-01-01 10:00', 20240101] },
  { rules: ['date_format:Y-m-d'], browser: ['2024-02-29', '0001-01-01'], server: ['0000-01-01', '2023-02-29', '24-01-01'] },
  { rules: ['date_format:d/m/Y'], browser: [], server: ['01/02/2031'] },
  { rules: ['after:2031-02-03'], browser: ['2031-02-04', '9999-12-31'], server: ['2031-02-03', '2031-02-02', 'tomorrow'] },
  { rules: ['after_or_equal:2026-12-02'], browser: ['2026-12-02', '2026-12-03'], server: ['2026-12-01'] },
  // Only a date written as YYYY-MM-DD goes to the browser.
  { rules: ['after_or_equal:today'], browser: [], server: ['2026-12-01', '2026-12-02', '2026-12-03'] },
  { rules: ['before:tomorrow'], browser: [], server: ['2026-12-02', '2026-12-03'] },
  { rules: ['before_or_equal:2031-02-03'], browser: ['2031-02-03'], server: ['2031-02-04'] },
  { rules: ['date_equals:2031-02-03'], browser: ['2031-02-03'], server: ['2031-02-04', '2031-02-03 00:00:00'] },
  { rules: ['date_format:Y-m-d', 'after:2031-02-03'], browser: ['2031-02-04'], server: ['2031-02-03'] },
  // With date_format, Laravel reads the date in the rule with that format, so the year 99 here, and 1999 without it.
  { rules: ['date_format:Y-m-d', 'before:99-12-31'], browser: [], server: ['1990-01-01', '0098-01-01'] },
  { rules: ['before:99-12-31'], browser: [], server: ['1990-01-01', '2000-01-01'] },
  { rules: ['after:now'], browser: [], server: ['2031-02-04'] },
  { rules: ['after:2031-02-03T00:00:00+09:00'], browser: [], server: ['2031-02-04'] },
  // As text, a year of five digits sorts before 2031.
  { rules: ['after:+10000-01-01'], browser: [], server: ['2031-02-04', '9999-12-31'] },
]

const laravel = (): { pcre: string; laravel: string; groups: Array<{ schema: ValidationSchema; passes: boolean[] }> } => {
  const input = JSON.stringify(groups.map(({ rules, browser, server = [] }) => ({ rules, values: [...browser, ...server] })))
  const script = decodeURIComponent(new URL('laravel.php', import.meta.url).pathname)
  return JSON.parse(execFileSync('php', [script], { input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
}

describe.runIf(process.env.PARITY)('the browser and Laravel', () => {
  it('decide every value the same way', () => {
    const answers = laravel()
    console.log(`PCRE ${answers.pcre}, Laravel ${answers.laravel}, Node ${process.versions.node} with Unicode ${process.versions.unicode}`)

    groups.forEach(({ rules, browser, server = [] }, i) => {
      const { schema, passes } = answers.groups[i]

      ;[...browser, ...server].forEach((value, j) => {
        const result = checkField(schema, browserRules, 'value', { value })
        const decided = result.message !== null ? 'fail' : result.server ? 'server' : 'pass'
        const expected = j >= browser.length ? 'server' : passes[j] ? 'pass' : 'fail'
        expect(decided, `${rules.join(' ')} with ${JSON.stringify(value).slice(0, 40)}`).toBe(expected)
      })
    })
  }, 60_000)
})
