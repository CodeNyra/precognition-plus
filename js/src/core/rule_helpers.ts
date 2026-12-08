import type { RuleContext, RuleValidator } from './types'
import { isNumeric, isPlainObject, phpText, trimEnds } from './utils'

// Checks call this when they can't decide. The engine sends the field to the server on any throw.
export const askServer = (): never => {
  throw new Error('Left to the server')
}

// Strings as they are, and numbers as PHP would write them (or the server decides). undefined otherwise.
export const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : typeof value === 'number' ? (phpText(value) ?? askServer()) : undefined

// Like textOf, for rules that only take text and whole numbers. Anything else goes to the server.
export const plainText = (value: unknown): string => textOf(value) ?? askServer()

// PHP's trim(), which only strips spaces, tabs, newlines, NUL and \v.
export const phpTrim = (text: string) => trimEnds(text, /^[ \t\n\r\0\v]$/)

export const param = (rule: { params: string[] }, index = 0) => Number(rule.params[index])

// A real YYYY-MM-DD date. Laravel reads anything else with strtotime(), so the server decides.
export function isoDate(value: unknown): string {
  const match = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null
  if (!match) return askServer()
  const [year, month, day] = match.slice(1).map(Number)
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
  return year > 0 && days !== undefined && day >= 1 && day <= days ? (value as string) : askServer()
}

// Both dates are midnight in the app's timezone, so their text orders them. The rule's date can go
// stale, so only a pass is trusted.
export const compareDates =
  (passes: (order: number) => boolean): RuleValidator =>
  (value, rule) => {
    const date = isoDate(value)
    const other = rule.params[0] ?? askServer()
    return passes(date < other ? -1 : date > other ? 1 : 0) || askServer()
  }

// An exact decimal, compared the way brick/math does, kept as its digits and its decimal places.
type Decimal = { digits: bigint; scale: number }

// Parses a plain decimal like 12, -0.5, 1. or .5. Anything else goes to the server.
function decimal(text: string): Decimal {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(text)
  const fraction = match?.[3] ?? ''
  if (!match || match[2] + fraction === '') return askServer()
  return { digits: BigInt(match[2] + fraction) * (match[1] === '-' ? -1n : 1n), scale: fraction.length }
}

function compare(a: Decimal, b: Decimal): number {
  const scale = Math.max(a.scale, b.scale)
  const x = a.digits * 10n ** BigInt(scale - a.scale)
  const y = b.digits * 10n ** BigInt(scale - b.scale)
  return x === y ? 0 : x < y ? -1 : 1
}

// Like Laravel's getSize(), the item count for a list, the length for text, or the value in a numeric field.
function sizeOf(value: unknown, context: RuleContext): Decimal {
  if (Array.isArray(value)) return { digits: BigInt(value.length), scale: 0 }
  if (isPlainObject(value)) return { digits: BigInt(Object.keys(value).length), scale: 0 }
  const text = plainText(value)
  if (context.field.type === 'numeric' && isNumeric(text)) {
    // Laravel puts numbers with an exponent through a range check that apps can configure.
    return /[eE]/.test(text) ? askServer() : decimal(phpTrim(text))
  }
  return { digits: BigInt([...text].length), scale: 0 }
}

export function sizeComparedTo(value: unknown, param: string, context: RuleContext): number {
  return compare(sizeOf(value, context), decimal(param))
}

// Up to 12.66 and 13.25, in compares loosely ('01' matches '1'), so a value that only matches loosely goes to the server.
export function isIn(value: unknown, options: string[]): boolean {
  const text = plainText(value)
  if (options.includes(text)) return true
  if (!isNumeric(text)) return false
  const number = Number(text)
  return options.some((option) => isNumeric(option) && Number(option) === number) ? askServer() : false
}

// The longest text checked here for each cost PHP sends with a pattern. JavaScript has no backtracking
// limit like PHP's, so each keeps the slowest pattern of that cost to about three seconds, or a few
// times that when groups or a long run of plain characters follow the repeats.
// Keep in step with MAX_COST in php/src/Support/JavaScriptPattern.php.
const REGEX_LIMITS = [Infinity, Infinity, 25_000, 1_250, 290, 125, 72, 50, 38]

// The longest text PHP is sure to finish for each cost. Past pcre.backtrack_limit's default of a
// million steps it gives up, and Laravel then fails regex but passes not_regex.
const PHP_LIMITS = [Infinity, 999_997, 1_411, 178, 66, 37, 25, 19, 15]

// Whether regex (or not_regex, when negated) passes. PHP matches bytes, its . matches \r and its $
// matches before a final newline, so text with those goes to the server, and so does text beyond
// ASCII that PHP may read differently. Even when it shouldn't, PHP's Unicode tables can differ from
// the browser's, so beyond ASCII only a pass is trusted and the server decides a failure. The
// server also decides a not_regex failure on text PHP may give up on.
export function pcrePasses(text: string, [pattern, flags = '', cost]: string[], negated: boolean): boolean {
  const ascii = isAscii(text)
  // Browsers run text beyond ASCII about twelve times slower, so it gets the next cost's limit. That
  // holds up to cost 6, so from cost 7 the server checks it.
  const limit = ascii ? REGEX_LIMITS[Number(cost)] : Number(cost) < 7 ? REGEX_LIMITS[Number(cost) + 1] : undefined

  if (text.length > (limit ?? -1) || /\r|\n$/.test(text) || (!ascii && !readsUnicodeAlike(pattern, flags, text))) {
    return askServer()
  }

  const passes = new RegExp(pattern, flags).test(text) !== negated
  // With pcre.jit off, PHP also counts each group it enters, so here each ( counts one more.
  const trusted = ascii && !(negated && text.length > (PHP_LIMITS[Number(cost) + pattern.split('(').length - 1] ?? -1))
  return passes || trusted ? passes : askServer()
}

// Text beyond ASCII needs the u flag. Even with it, PHP's \d, \w and \b and their capitals take
// digits and letters from any script, its \s and . read U+0085, U+180E, U+FEFF, U+2028 and U+2029
// differently, and it can't read a lone surrogate.
function readsUnicodeAlike(pattern: string, flags: string, text: string): boolean {
  const escapes = pattern.match(/\\./g) ?? []
  return flags.includes('u') && !escapes.some((escape) => 'dDwWbB'.includes(escape[1])) && !/[\p{Cs}\u0085\u180E\uFEFF\u2028\u2029]/u.test(text)
}

export const isAscii = (text: string) => /^[\x00-\x7F]*$/.test(text)

// Without :ascii, PHP's Unicode tables decide what counts as a letter, so only ASCII text is checked here.
export const pattern =
  (letters: RegExp, readsNumbers: boolean): RuleValidator =>
  (value, rule) => {
    const text = readsNumbers ? textOf(value) : typeof value === 'string' ? value : undefined
    if (text === undefined) return false
    return rule.params[0] === 'ascii' || isAscii(text) ? letters.test(text) : askServer()
  }

// Laravel releases disagree on values that aren't strings, so only strings are checked here.
export const affix =
  (matches: (text: string, needle: string) => boolean, negated: boolean): RuleValidator =>
  (value, rule) =>
    typeof value === 'string' ? rule.params.some((needle) => needle !== '' && matches(value, needle)) !== negated : askServer()

// The number of digits, or NaN if the text holds anything besides 0-9.
const digitLength = (text: string) => (/^[0-9]*$/.test(text) ? text.length : NaN)

export const digitCount =
  (fits: (length: number, rule: { params: string[] }) => boolean): RuleValidator =>
  (value, rule) =>
    fits(digitLength(plainText(value)), rule)
