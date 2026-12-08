import { client, type Config, HttpCancelledError, type HttpResponse, HttpResponseError } from 'laravel-precognition'
import { withAppRules } from '../browser_rules'
import { checkField, hasQuery, received, schemaKey } from './engine'
import type { RuleValidators, ValidationSchema } from './types'
import { findPath, hasFile, hasOwn, isPlainObject } from './utils'

type Errors = Record<string, string[]>
type Send = (url: string, data?: Record<string, unknown>, config?: Config) => Promise<unknown>

// Every method is wrapped so that a real submit (precognitive: false) clears the cache. GET and
// DELETE send their data in the query string, so beyond that they're left to plain Precognition.
const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'query'] as const

// The format of the rules. The server only sends rules to a browser that asks for this one, and
// marks its response with it.
const HEADER = 'Precognition-Rules'
const VERSION = '2'

// The forget of the installed setup, for forgetPrecognitionPlus().
let forgetInstalled: (() => void) | undefined

// Drops every form's rules and remembered answers. Call it after a save the package can't see, like a
// useHttp() submit, when rules or answers depend on what was saved. Each form fetches its rules again.
export function forgetPrecognitionPlus(): void {
  forgetInstalled?.()
}

// rules holds the app's own browser checks by rule name, listed in config/precognition-plus.php on
// the server. See docs/custom-rules.md.
export function setupPrecognitionPlus(options: { rules?: RuleValidators } = {}): () => void {
  const validators = withAppRules(options.rules)
  let schemas = new Map<string, ValidationSchema | null>()
  let cache = new Map<string, { value: string; errors: Errors }>()
  // When each key's date rules go stale.
  let deadlines = new Map<string, { sent: Clock; ms: number }>()
  const inflight = new Map<string, AbortController>()
  // The latest check of each key, so the late answer of an older one, like one with a signal of its own, isn't kept.
  let turns = 0
  const latest = new Map<string, number>()

  // A visit or a submit can change both the rules and the answers (think of a unique check), so
  // drop them, and ignore late responses to requests sent before.
  let generation = 0
  const clear = () => {
    schemas = new Map()
    cache = new Map()
    deadlines = new Map()
  }
  const forget = () => {
    clear()
    generation++
  }
  // Inertia sends no inertia:navigate for a visit that ends on the same page, like a submit that
  // redirects back, so inertia:finish forgets too. So does inertia:start, since a visit's own
  // onSuccess runs before it finishes and can check the form. A poll, a partial reload or a prefetch
  // keeps the page and its forms, so they keep their rules and answers. On a page from
  // router.query(), polls and reloads use QUERY. A prefetch has its flag when it starts, but
  // Inertia clears it before the visit finishes, so prefetches are noted on the way.
  const prefetches = new WeakSet<object>()
  const prefetching = (event: Event) => {
    const visit = (event as CustomEvent<{ visit?: unknown }>).detail?.visit
    if (typeof visit === 'object' && visit !== null) prefetches.add(visit)
  }
  const visited = (event: Event) => {
    const visit = (event as CustomEvent<{ visit?: Visit }>).detail?.visit
    const kept =
      (visit !== undefined && (visit.prefetch === true || prefetches.has(visit))) ||
      ((visit?.method === 'get' || visit?.method === 'query') && (visit.poll === true || [visit.only, visit.except, visit.reset].some((keys) => keys?.length)))
    if (!kept) forget()
  }
  globalThis.document?.addEventListener('inertia:start', visited)
  globalThis.document?.addEventListener('inertia:navigate', forget)
  globalThis.document?.addEventListener('inertia:prefetching', prefetching)
  globalThis.document?.addEventListener('inertia:finish', visited)
  forgetInstalled = forget

  // A cached answer holds while the field keeps its value. Values are tagged with their type, so a
  // missing value, null and an object never look the same.
  const tagged = (value: unknown): unknown => {
    if (value === null) return ['null']
    if (typeof value !== 'object') return [typeof value, typeof value === 'string' || typeof value === 'boolean' ? value : String(value)]
    return Array.isArray(value) ? ['list', value.map(tagged)] : ['object', Object.entries(value).map(([key, item]) => [key, tagged(item)])]
  }
  const valueOf = (data: unknown, entry: string) => {
    const found = findPath(data, entry)
    return JSON.stringify(found ? tagged(found.value) : ['missing'])
  }

  // Only a field whose rules read nothing but its own value, and whose answer can't change on its
  // own, keeps its answer, like one with unique. Laravel answers it the same whatever else the form
  // holds. Names with a * or an escaped dot don't, since they don't name a single value.
  const cacheable = (schema: ValidationSchema, entry: string) =>
    hasOwn(schema, entry) && !/[*\\]/.test(entry) && !schema[entry].fresh && !schema[entry].depends?.length
  // A field isn't cached when its value serializes to over 10,000 characters, so it goes to the
  // server every time.
  const remember = (since: number, turn: number, key: string, values: Map<string, string>, server: Errors) => {
    if (since !== generation || latest.get(key) !== turn) return
    for (const [entry, value] of values) {
      if (value.length > 10_000) continue
      cache.set(`${key} ${entry}`, { value, errors: hasOwn(server, entry) ? { [entry]: server[entry] } : {} })
    }
  }

  const originals = Object.fromEntries(METHODS.map((method) => [method, client[method]])) as Record<
    (typeof METHODS)[number],
    Send
  >

  for (const method of METHODS) {
    const intercept = (url: string, data: Record<string, unknown> = {}, config: Config = {}): (() => unknown) => {
      const key = schemaKey(routedMethod(method, data), url)
      const only = config.only ?? config.validate

      // Any new request for this form makes its pending check stale, even one answered here.
      // laravel-precognition only cancels a check when the next one goes through it.
      inflight.get(key)?.abort()
      inflight.delete(key)

      // Date rules go stale at the server's midnight, and so do the answers cached with them and
      // those of checks still out, like one with a signal of its own.
      const deadline = deadlines.get(key)
      if (deadline && elapsed(deadline.sent) >= deadline.ms) {
        schemas.delete(key)
        deadlines.delete(key)
        for (const cached of Array.from(cache.keys())) if (cached.startsWith(`${key} `)) cache.delete(cached)
        generation++
      }

      const since = generation
      const turn = ++turns
      latest.set(key, turn)

      // A submit forgets when it goes out too, so a check from its own callbacks asks again.
      if (config.precognitive === false) {
        return () => {
          forget()
          return Promise.resolve(originals[method](url, data, config)).finally(forget)
        }
      }

      // Every check from here on can be cancelled by the next request for this form, except one
      // with a signal of its own, which is the app's to cancel, as in laravel-precognition. What
      // the app's onFinish returns is passed on, since laravel-precognition waits for a promise.
      const cancellable = (options: Config): Config => {
        if (options.signal) return options
        const controller = new AbortController()
        inflight.set(key, controller)
        return {
          ...options,
          signal: controller.signal,
          onFinish: () => {
            if (inflight.get(key) === controller) inflight.delete(key)
            return options.onFinish?.()
          },
        }
      }
      const check = (options: Config) => originals[method](url, data, cancellable(options))
      // A check that goes out whole gets a newer answer for every touched field than one cached, and
      // one without a list of fields, or with a * name, for any field it may cover.
      const whole = () => {
        const names = Array.from(only ?? ['*'])
        for (const cached of Array.from(cache.keys())) {
          if (names.some((name) => (name.includes('*') ? cached.startsWith(`${key} `) : cached === `${key} ${name}`))) cache.delete(cached)
        }
        return () => check(config)
      }

      // Leave it to plain Precognition for GET and DELETE, when there's nothing to validate, the
      // data isn't a plain object or holds a file, or the config changes what gets sent (params,
      // data, url, baseURL, method or Content-Type) or the method Laravel routes it by, which
      // X-HTTP-Method-Override picks ahead of _method.
      if (
        method === 'get' ||
        method === 'delete' ||
        !only ||
        !isPlainObject(data) ||
        hasFile(data) ||
        (['params', 'data', 'url', 'baseURL', 'method'] as const).some((option) => config[option] !== undefined) ||
        Object.keys(config.headers ?? {}).some((name) => ['content-type', 'x-http-method-override'].includes(name.toLowerCase()))
      ) {
        return whole()
      }

      const schema = schemas.get(key)
      const touched = Array.from(only)

      if (schema === undefined) {
        // An app's own rules key comes without the header.
        const rulesIn = (response: HttpResponse) => {
          const rules = response.headers?.['precognition-rules'] === VERSION && typeof response.data === 'object' ? response.data?.rules : undefined
          // PHP writes the rules of fields named 0, 1 and so on as a list, and no rules as [].
          return rules && typeof rules === 'object' ? (Object.fromEntries(Object.entries(rules)) as ValidationSchema) : null
        }
        // Don't cache answers when the data can't be serialized, like with a BigInt.
        const first = received(data, hasQuery(url))
        const copy = first?.data
        const sent = now()
        const learn = (response: HttpResponse, server: Errors | null = {}) => {
          if (since !== generation) return
          const learned = rulesIn(response)
          // A 422 without rules that isn't about the fields sent came before the FormRequest, like from
          // a captcha that middleware checks first, so the next check asks for the rules again.
          if (learned === null && response.status === 422 && !concerns(response, touched)) return
          // Without Inertia visits to clear it, the cache starts over once it holds 50 URLs.
          if (!schemas.has(key) && schemas.size >= 50) clear()
          schemas.set(key, learned)
          const expires = Object.values(learned ?? {}).flatMap((field) => (typeof field.expires === 'number' ? [field.expires] : []))
          if (expires.length) deadlines.set(key, { sent, ms: Math.min(...expires) * 1000 })
          // Only an answer about a single field sent is kept, since the server answered the others too.
          if (first === null || learned === null || server === null || touched.length !== 1 || !cacheable(learned, touched[0])) return
          remember(since, turn, key, new Map([[touched[0], valueOf(copy, touched[0])]]), server)
        }

        // The server turns a pass into a 200 with the rules. An app's onPrecognitionSuccess can
        // return a promise of nothing, which leaves onSuccess without a response.
        const passWithRules = (response?: HttpResponse) => response?.status === 200 && response.headers?.['precognition-success'] === 'true'

        return () => check({
          ...config,
          headers: { ...config.headers, [HEADER]: VERSION },
          // An app's determineSuccessUsing() may accept that 200 here, but onSuccess handles it, so
          // the app's callbacks run once.
          onPrecognitionSuccess: (response) => {
            if (passWithRules(response)) return response
            learn(response)
            return config.onPrecognitionSuccess?.(response) ?? response
          },
          // When the browser can't read the rules header, like on another origin that doesn't expose
          // it, the form works as plain Precognition.
          onSuccess: (response) => {
            if (!passWithRules(response)) {
              return config.onSuccess?.(response) ?? response
            }

            learn(response)
            return succeed(config, { ...response, status: 204, data: '' })
          },
          onValidationError: (response, error) => {
            learn(response, answers(response, touched))
            return config.onValidationError ? config.onValidationError(response, error) : Promise.reject(error)
          },
        })
      }

      if (schema === null) {
        return () => check(config)
      }

      // No prototype, so a field named __proto__ keeps its errors.
      const local: Errors = Object.create(null)
      const kept: Errors = Object.create(null)
      const send: string[] = []
      const values = new Map<string, string>()
      const sent = received(data, hasQuery(url))

      for (const entry of touched) {
        // A * name, and a field the server has to answer that keeps no answer, send the whole check
        // to the server as it is, so Laravel answers every touched field, as with plain Precognition.
        if (entry.includes('*')) return whole()

        const { message, server } = checkField(schema, validators, entry, data, sent)

        // An empty message still counts as a failure, like in Laravel.
        if (message !== null) {
          local[entry] = [message]
          continue
        }

        if (!server) continue

        if (sent === null || !cacheable(schema, entry)) return whole()

        const value = valueOf(sent.data, entry)
        const cached = cache.get(`${key} ${entry}`)

        if (cached?.value === value) {
          Object.assign(kept, cached.errors)
        } else {
          send.push(entry)
          values.set(entry, value)
        }
      }

      const errors = (server: Errors = {}) => ({ ...kept, ...server, ...local })

      if (send.length === 0) {
        return () => answer(cancellable(config), errors())
      }

      // The fields sent read nothing but their own values, so Laravel needs no other field's rules.
      // The server passed what it was sent, but other fields failed here, so it's a failure, and
      // the check resolves with what the app's onValidationError returned, as a 422 does.
      let failed = false
      let result: unknown

      return () => check({
        ...config,
        only: send,
        onPrecognitionSuccess: (response) => {
          remember(since, turn, key, values, {})
          const all = errors()
          failed = Object.keys(all).length > 0
          if (!failed) return config.onPrecognitionSuccess?.(response) ?? response
          result = fail(config, all)
          return result
        },
        onSuccess: (response) => (failed ? response : (config.onSuccess?.(response) ?? response)),
        onValidationError: (response) => {
          const server = answers(response, send)
          if (server) remember(since, turn, key, values, server)
          return fail(config, errors(errorsIn(response) ?? {}), response)
        },
      }).then((value) => (failed ? result : value))
    }

    // If the data can't be walked (a cycle, for example), fall back to plain Precognition. The
    // request goes out after the try, so what an app's onBefore or onStart throws stays the app's.
    client[method] = (url, data, config) => {
      let request: () => unknown

      try {
        request = intercept(url, data, config)
      } catch {
        return originals[method](url, data, config)
      }

      return request() as Promise<unknown>
    }
  }

  return () => {
    for (const method of METHODS) client[method] = originals[method]
    globalThis.document?.removeEventListener('inertia:start', visited)
    globalThis.document?.removeEventListener('inertia:navigate', forget)
    globalThis.document?.removeEventListener('inertia:prefetching', prefetching)
    globalThis.document?.removeEventListener('inertia:finish', visited)
    if (forgetInstalled === forget) forgetInstalled = undefined
  }
}

type Clock = { wall: number; monotonic: number }

// The parts of an Inertia visit that inertia:start and inertia:finish read.
type Visit = { method?: string; only?: string[]; except?: string[]; reset?: string[]; poll?: boolean; prefetch?: boolean }

const now = (): Clock => ({ wall: Date.now(), monotonic: performance.now() })

// The wall clock keeps running while a laptop sleeps, and performance.now() ignores clock changes.
const elapsed = (since: Clock) => {
  const current = now()
  return Math.max(current.wall - since.wall, current.monotonic - since.monotonic)
}

// The method Laravel routes a POST by. A string _method field overrides it.
function routedMethod(method: string, data: unknown): string {
  return method === 'post' && isPlainObject(data) && typeof data._method === 'string' ? data._method : method
}

// PHP writes the errors of fields named 0, 1 and so on as a list.
const errorsIn = (response: HttpResponse): Errors | null => {
  const errors: unknown = response.data?.errors
  return isPlainObject(errors) ? (errors as Errors) : Array.isArray(errors) ? Object.fromEntries(Object.entries(errors)) : null
}

// Whether a 422 is about the fields sent, as one from validating them is. One without errors, like
// from abort(422), or with errors for another field, like a captcha that middleware checks first, isn't.
// A * in a sent name stands for any one key, so items.*.sku covers an error for items.0.sku.
// Laravel reports a key with an escaped dot, like a\.b, as a.b.
function concerns(response: HttpResponse, sent: string[]): boolean {
  const names = Object.keys(errorsIn(response) ?? {}).map((name) => name.split('.'))
  const patterns = sent.map((entry) => entry.split('\\.').join('.').split('.'))
  const covers = (pattern: string[], name: string[]) => pattern.length === name.length && pattern.every((part, i) => part === '*' || part === name[i])
  return names.length > 0 && names.every((name) => patterns.some((pattern) => covers(pattern, name)))
}

// The errors of a 422 whose answers can be remembered. With more than one field sent, a rule of one
// can fail another by name, and the 422 can come before all their rules ran, like from
// failedAuthorization() throwing for one of them, so only a 422 about the single field sent counts.
function answers(response: HttpResponse, sent: string[]): Errors | null {
  const names = Object.keys(errorsIn(response) ?? {})
  return sent.length === 1 && names.length === 1 && names[0] === sent[0] ? errorsIn(response) : null
}

function fail(config: Config, errors: Errors, base?: HttpResponse): unknown {
  const response: HttpResponse = {
    status: 422,
    headers: { ...base?.headers, precognition: 'true' },
    // Laravel's message is its first error, followed by a count of the others when there are more.
    data: { message: Object.values(errors)[0]?.[0], ...(typeof base?.data === 'object' ? base.data : {}), errors },
  }
  const error = new HttpResponseError(response)

  return config.onValidationError ? config.onValidationError(response, error) : Promise.reject(error)
}

// onBefore and onStart run before there's a promise, as in laravel-precognition, so what they throw
// is thrown at the call. The other callbacks run after the call has returned, as they do when a
// response has to arrive first, and what they throw rejects the promise. A newer request for the
// form that came in meanwhile cancels the check, as it cancels one that went to the server.
function answer(config: Config, errors: Errors): Promise<unknown> {
  if (config.onBefore?.() === false) return Promise.resolve(null)

  config.onStart?.()

  // onFinish runs in the same step as the cancelling, so a cancelled check has finished before
  // the newer one's callbacks run.
  const settle = async () => {
    await null

    try {
      if (config.signal?.aborted) throw new HttpCancelledError()

      return await (Object.keys(errors).length
        ? fail(config, errors)
        : succeed(config, { status: 204, data: '', headers: { precognition: 'true', 'precognition-success': 'true' } }))
    } finally {
      await config.onFinish?.()
    }
  }

  return settle()
}

// Like laravel-precognition, which only falls back to the response when a callback returns nothing,
// not when it returns a promise of nothing.
async function succeed(config: Config, response: HttpResponse): Promise<unknown> {
  const payload = await (config.onPrecognitionSuccess?.(response) ?? response)
  return await (config.onSuccess?.(payload as HttpResponse) ?? payload)
}
