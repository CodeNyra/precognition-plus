import { client, type Config, HttpCancelledError, HttpNetworkError, type HttpResponse, HttpResponseError } from 'laravel-precognition'
import { withAppRules } from '../browser_rules'
import { checkField, hasQuery, received, schemaKey } from './engine'
import type { RuleValidators, ValidationSchema } from './types'
import { findPath, hasFile, hasOwn, isPlainObject } from './utils'

type Errors = Record<string, string[]>
type Send = (url: string, data?: Record<string, unknown>, config?: Config) => Promise<unknown>

// What's known about the forms that send to one method and URL with the same headers.
type Form = {
  // Undefined until the server answers, and null when it sends none.
  rules?: ValidationSchema | null
  // The value each field last passed the server with.
  passes: Map<string, string>
  // Counts the checks, so the late answer of an older one, like one with a signal of its own, isn't kept.
  turn: number
}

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
  const forms = new Map<string, Form>()
  const inflight = new Map<string, AbortController>()

  const formFor = (key: string): Form => {
    const known = forms.get(key)
    if (known) return known
    // Without Inertia visits to clear them, the forms start over once there are 50.
    if (forms.size >= 50) forms.clear()
    const form = { passes: new Map(), turn: 0 }
    forms.set(key, form)
    return form
  }
  // A visit or a submit can change both the rules and the answers (think of a unique check), so
  // drop them. The late response to a check sent before only changes the form it came from, which
  // nothing reads anymore.
  const forget = () => forms.clear()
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

  // A cached pass holds while the field keeps its value. Values are tagged with their type, so a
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

  const originals = Object.fromEntries(METHODS.map((method) => [method, client[method]])) as Record<
    (typeof METHODS)[number],
    Send
  >

  for (const method of METHODS) {
    const intercept = (url: string, data: Record<string, unknown> = {}, config: Config = {}): (() => unknown) => {
      const route = schemaKey(routedMethod(method, data), url)
      const only = config.only ?? config.validate

      // Any new request for this form makes its pending check stale, even one answered here.
      // laravel-precognition only cancels a check when the next one goes through it. As there, a
      // fingerprint of the app's own picks the checks that cancel each other, and null cancels none.
      const fingerprint = config.fingerprint === undefined ? route : config.fingerprint
      if (fingerprint !== null) {
        inflight.get(fingerprint)?.abort()
        inflight.delete(fingerprint)
      }

      // A submit forgets when it goes out too, so a check from its own callbacks asks again.
      if (config.precognitive === false) {
        return () => {
          forget()
          return Promise.resolve(originals[method](url, data, config)).finally(forget)
        }
      }

      // The headers count too, since the server can pick the rules by them, like by a tenant's id.
      const key = route + headersKey(config)
      const form = formFor(key)
      const turn = ++form.turn

      // Only a pass is kept. A failure can go stale, like a name that was taken and is free again,
      // and showing it would turn away a value Laravel takes. A value that serializes to over
      // 10,000 characters isn't kept, so it goes to the server every time.
      const remember = (values: Map<string, string>) => {
        if (form.turn !== turn) return
        for (const [entry, value] of values) {
          if (value.length <= 10_000) form.passes.set(entry, value)
        }
      }

      // Every check from here on can be cancelled by the next request for this form, except one
      // with a signal of its own, which is the app's to cancel, as in laravel-precognition. What
      // the app's onFinish returns is passed on, since laravel-precognition waits for a promise.
      const cancellable = (options: Config): Config => {
        if (options.signal || fingerprint === null) return options
        const controller = new AbortController()
        inflight.set(fingerprint, controller)
        return {
          ...options,
          signal: controller.signal,
          onFinish: () => {
            if (inflight.get(fingerprint) === controller) inflight.delete(fingerprint)
            return options.onFinish?.()
          },
        }
      }
      const check = (options: Config) => originals[method](url, data, cancellable(options))
      // A check that goes out whole gets a newer answer for every touched field than one kept, and
      // one without a list of fields, or with a * name, for any field it may cover.
      const dropPasses = () => {
        const names = Array.from(only ?? ['*'])
        if (names.some((name) => name.includes('*'))) form.passes.clear()
        else for (const name of names) form.passes.delete(name)
      }
      const whole = () => {
        dropPasses()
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

      const touched = Array.from(only)

      // Sends the whole check and learns the rules from its response.
      const fetchRules = () => {
        dropPasses()
        // Don't keep answers when the data can't be serialized, like with a BigInt.
        const first = received(data, hasQuery(url))
        const copy = first?.data
        const learn = (response: HttpResponse, passed = true) => {
          const learned = rulesIn(response)
          // A 422 without rules that isn't about the fields sent came before the FormRequest, like from
          // a captcha that middleware checks first, so the next check asks for the rules again.
          if (learned === null && response.status === 422 && !concerns(response, touched)) return
          form.rules = learned
          // Only the pass of a single field sent is kept, since the server answered the others too.
          if (first === null || learned === null || !passed || touched.length !== 1 || !cacheable(learned, touched[0])) return
          remember(new Map([[touched[0], valueOf(copy, touched[0])]]))
        }

        // The app's onFinish waits, since the check can take a second request.
        let started = false
        const finish = async () => {
          if (started) await config.onFinish?.()
        }

        return () => check({
          ...config,
          headers: { ...config.headers, [HEADER]: VERSION },
          onStart: () => {
            started = true
            config.onStart?.()
          },
          onFinish: undefined,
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
            learn(response, false)
            return config.onValidationError ? config.onValidationError(response, error) : Promise.reject(error)
          },
        }).then(
          async (result) => {
            await finish()
            return result
          },
          async (error: unknown) => {
            if (!(error instanceof HttpNetworkError)) {
              await finish()
              throw error
            }

            // Another origin whose CORS settings don't allow the rules header looks like a network
            // error, so ask again without it, as part of the same check. Once that gets an answer,
            // the form works as plain Precognition. When the server is out of reach it gets none,
            // and the next check asks for the rules again.
            const plain = () => {
              form.rules = null
            }
            return check({ ...config, onBefore: undefined, onStart: undefined }).then(
              (result) => {
                plain()
                return result
              },
              (failure: unknown) => {
                if (failure instanceof HttpResponseError) plain()
                throw failure
              },
            )
          },
        )
      }

      const { rules } = form

      if (rules === undefined) return fetchRules()

      if (rules === null) {
        return () => check(config)
      }

      // No prototype, so a field named __proto__ keeps its errors.
      const local: Errors = Object.create(null)
      const send: string[] = []
      const values = new Map<string, string>()
      const sent = received(data, hasQuery(url))

      for (const entry of touched) {
        // A * name, and a field the server has to answer that keeps no answer, send the whole check
        // to the server as it is, so Laravel answers every touched field, as with plain Precognition.
        if (entry.includes('*')) return whole()

        const { message, server } = checkField(rules, validators, entry, data, sent)

        // The input has changed since rules() read it, so the rules may have too, and showing this
        // error could turn away a value Laravel takes.
        if (message !== null && rules[entry].varies) return fetchRules()

        // An empty message still counts as a failure, like in Laravel.
        if (message !== null) {
          local[entry] = [message]
          continue
        }

        if (!server) continue

        if (sent === null || !cacheable(rules, entry)) return whole()

        const value = valueOf(sent.data, entry)

        if (form.passes.get(entry) !== value) {
          send.push(entry)
          values.set(entry, value)
        }
      }

      const errors = (server: Errors = {}) => ({ ...server, ...local })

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
          remember(values)
          const all = errors()
          failed = Object.keys(all).length > 0
          if (!failed) return config.onPrecognitionSuccess?.(response) ?? response
          result = fail(config, all)
          return result
        },
        onSuccess: (response) => (failed ? response : (config.onSuccess?.(response) ?? response)),
        onValidationError: (response) => {
          // The pass of an older value goes too, so the field asks again when it comes back.
          for (const entry of send) form.passes.delete(entry)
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

// The parts of an Inertia visit that inertia:start and inertia:finish read.
type Visit = { method?: string; only?: string[]; except?: string[]; reset?: string[]; poll?: boolean; prefetch?: boolean }

// The method Laravel routes a POST by. A string _method field overrides it.
function routedMethod(method: string, data: unknown): string {
  return method === 'post' && isPlainObject(data) && typeof data._method === 'string' ? data._method : method
}

// The request's own headers as text, in the same order however they're written.
function headersKey(config: Config): string {
  const headers = Object.entries(config.headers ?? {}).filter(([, value]) => value !== undefined)
  return headers.length ? ` ${JSON.stringify(headers.map(([name, value]) => [name.toLowerCase(), String(value)]).sort())}` : ''
}

// The rules a response carries. An app's own rules key comes without the header.
function rulesIn(response: HttpResponse): ValidationSchema | null {
  const rules = response.headers?.['precognition-rules'] === VERSION && typeof response.data === 'object' ? response.data?.rules : undefined
  // PHP writes the rules of fields named 0, 1 and so on as a list, and no rules as [].
  return rules && typeof rules === 'object' ? Object.fromEntries(Object.entries(rules)) : null
}

// The server turns a pass into a 200 with the rules. An app's onPrecognitionSuccess can return a
// promise of nothing, which leaves onSuccess without a response.
const passWithRules = (response?: HttpResponse) => response?.status === 200 && response.headers?.['precognition-success'] === 'true'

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
