// @vitest-environment jsdom
import { Form, useForm } from '@inertiajs/vue3'
import { client, HttpCancelledError, HttpNetworkError, HttpResponseError } from 'laravel-precognition'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { forgetPrecognitionPlus, type RuleValidator, setupPrecognitionPlus } from '../src'
import { field, schema } from './fixtures'
import { fakeServer, navigate } from './setup'

let uninstall: () => void
let server: ReturnType<typeof fakeServer>

beforeEach(() => {
  server = fakeServer({ 'post /users': schema })
  uninstall = setupPrecognitionPlus()
})
afterEach(() => uninstall())

const blank = () => ({ name: '', email: '', password: '', password_confirmation: '', age: '', items: [] as { sku: string }[] })

const precognitive = (data = blank()) => useForm('post', '/users', data).setValidationTimeout(1)

async function learnRules(form: ReturnType<typeof precognitive>) {
  form.age = '30'
  form.validate('age')
  await vi.waitFor(() => expect(form.valid('age')).toBe(true))
  expect(server.requests).toEqual([{ method: 'post', url: '/users', only: 'age', rules: true }])
  server.requests.length = 0
}

describe('stock Inertia useForm(method, url, data)', () => {
  it('fetches the rules with the first request, then checks browser fields locally', async () => {
    const form = precognitive()
    form.name = 'Taylor'
    form.validate('name')
    await vi.waitFor(() => expect(form.valid('name')).toBe(true))
    expect(server.requests).toEqual([{ method: 'post', url: '/users', only: 'name', rules: true }])

    form.name = 'Way too long name'
    form.validate('name')
    await vi.waitFor(() => expect(form.errors).toEqual({ name: 'max failed' }))

    form.name = 'Otwell'
    form.validate('name')
    await vi.waitFor(() => expect(form.valid('name')).toBe(true))

    expect(form.errors).toEqual({})
    expect(server.requests).toHaveLength(1)
  })

  it('fetches the rules with a request that validates nothing', async () => {
    await client.post('/users', blank(), { validate: [] })
    const form = precognitive()
    form.name = 'Taylor'
    form.validate('name')
    await vi.waitFor(() => expect(form.valid('name')).toBe(true))

    expect(server.requests).toEqual([{ method: 'post', url: '/users', only: '', rules: true }])
  })

  it('clears earlier errors when the first request passes', async () => {
    const form = precognitive()
    form.setError('name', 'Left over from a failed submit.')
    form.name = 'Taylor'
    form.validate('name')
    await vi.waitFor(() => expect(form.errors).toEqual({}))

    expect(form.valid('name')).toBe(true)
    expect(server.requests).toEqual([{ method: 'post', url: '/users', only: 'name', rules: true }])
  })

  it("clears earlier errors and works as plain Precognition when it can't read the rules header, like on another origin", async () => {
    const asked: unknown[] = []
    client.useHttpClient({
      request: async (config) => {
        asked.push(config.headers?.['Precognition-Rules'])
        // The origin exposes Precognition-Success, which plain Precognition needs, but not Precognition-Rules.
        const headers = { precognition: 'true', 'precognition-success': 'true' }
        return config.headers?.['Precognition-Rules'] === '2' ? { status: 200, data: { rules: schema }, headers } : { status: 204, data: '', headers }
      },
    })
    const form = precognitive()
    form.setError('name', 'Left over from a failed submit.')
    form.name = 'Taylor'
    form.validate('name')
    await vi.waitFor(() => expect(form.errors).toEqual({}))
    form.name = 'Otwell'
    form.validate('name')
    await vi.waitFor(() => expect(asked).toHaveLength(2))

    expect(asked).toEqual(['2', undefined])
  })

  it("asks again without the rules header when another origin's CORS settings turn it away", async () => {
    const asked: unknown[] = []
    client.useHttpClient({
      request: async (config) => {
        asked.push(config.headers?.['Precognition-Rules'])
        // The browser fails the request before it's sent, which looks like a network error.
        if (config.headers?.['Precognition-Rules']) throw new HttpNetworkError('Failed to fetch')
        return { status: 204, data: '', headers: { precognition: 'true', 'precognition-success': 'true' } }
      },
    })
    const form = precognitive()
    form.name = 'Taylor'
    form.validate('name')
    await vi.waitFor(() => expect(form.valid('name')).toBe(true))
    form.name = 'Otwell'
    form.validate('name')
    await vi.waitFor(() => expect(asked).toHaveLength(3))

    expect(asked).toEqual(['2', undefined, undefined])
  })

  it('still rejects with a network error when the server is out of reach', async () => {
    client.useHttpClient({ request: () => Promise.reject(new HttpNetworkError('Failed to fetch')) })

    await expect(client.post('/users', blank(), { validate: ['name'] })).rejects.toThrow(HttpNetworkError)
  })

  it("runs a check's callbacks once when it asks again, and fetches the rules once the server is back", async () => {
    const asked: unknown[] = []
    const ran: string[] = []
    let reachable = false
    client.useHttpClient({
      request: async (config) => {
        asked.push(config.headers?.['Precognition-Rules'])
        if (!reachable) throw new HttpNetworkError('Failed to fetch')
        return { status: 204, data: '', headers: { precognition: 'true', 'precognition-success': 'true' } }
      },
    })
    // An app's onBeforeValidation can turn away a check whose data it has seen.
    const check = () =>
      client.post('/users', blank(), {
        validate: ['name'],
        onBefore: () => ran.push('before') === 1,
        onStart: () => void ran.push('start'),
        onFinish: () => void ran.push('finish'),
      })

    await expect(check()).rejects.toThrow(HttpNetworkError)
    expect(ran).toEqual(['before', 'start', 'finish'])
    expect(asked).toEqual(['2', undefined])

    reachable = true
    ran.length = 0
    await check()
    expect(asked).toEqual(['2', undefined, '2'])
  })

  it("asks again without the app's onBefore when CORS turns the rules header away", async () => {
    const ran: string[] = []
    client.useHttpClient({
      request: async (config) => {
        if (config.headers?.['Precognition-Rules']) throw new HttpNetworkError('Failed to fetch')
        return { status: 204, data: '', headers: { precognition: 'true', 'precognition-success': 'true' } }
      },
    })

    const response = await client.post('/users', blank(), {
      validate: ['name'],
      onBefore: () => ran.push('before') === 1,
      onStart: () => void ran.push('start'),
      onPrecognitionSuccess: () => void ran.push('success'),
      onFinish: () => void ran.push('finish'),
    })

    expect(response).toMatchObject({ status: 204 })
    expect(ran).toEqual(['before', 'start', 'success', 'finish'])
  })

  it('picks up the rules from a failing first request', async () => {
    server.failWith({ email: ['The email has already been taken.'] })
    const form = precognitive()
    form.email = 'taken@laravel.com'
    form.validate('email')
    await vi.waitFor(() => expect(form.errors).toEqual({ email: 'The email has already been taken.' }))

    form.name = 'Way too long name'
    form.validate('name')
    await vi.waitFor(() => expect(form.errors).toEqual({ email: 'The email has already been taken.', name: 'max failed' }))

    // A failure isn't cached, so email is asked again, and name stays in the browser.
    expect(server.requests.map((request) => request.only)).toEqual(['email', 'email'])
  })

  it('only asks the server about server fields that changed', async () => {
    const form = precognitive()
    await learnRules(form)
    form.name = 'Taylor'
    form.validate('name')
    form.email = 'taylor@laravel.com'
    form.validate('email')
    await vi.waitFor(() => expect(form.valid('email')).toBe(true))

    form.name = 'Otwell'
    form.validate('name')
    await vi.waitFor(() => expect(form.valid('name')).toBe(true))

    expect(server.requests).toEqual([{ method: 'post', url: '/users', only: 'email' }])
  })

  it('keeps server errors and browser errors side by side', async () => {
    server.failWith({ email: ['The email has already been taken.'] })
    const form = precognitive()
    await learnRules(form)
    form.email = 'taken@laravel.com'
    form.validate('email')
    await vi.waitFor(() => expect(form.errors).toEqual({ email: 'The email has already been taken.' }))

    form.password = 'short'
    form.validate('password')
    await vi.waitFor(() => expect(form.errors).toEqual({ email: 'The email has already been taken.', password: 'min failed' }))

    // A failure isn't cached, so email is asked again, and password stays in the browser.
    expect(server.requests.map((request) => request.only)).toEqual(['email', 'email'])
  })

  it('reports browser errors when the server accepts the rest', async () => {
    const form = precognitive()
    await learnRules(form)
    form.password = 'short'
    form.email = 'taylor@laravel.com'
    form.touch('password')
    form.validate('email')
    await vi.waitFor(() => expect(form.errors).toEqual({ password: 'min failed' }))

    expect(form.valid('email')).toBe(true)
    expect(server.requests).toEqual([{ method: 'post', url: '/users', only: 'email' }])
  })

  it("doesn't ask the server while a browser rule fails", async () => {
    const form = precognitive()
    await learnRules(form)
    form.email = 'not-an-email'
    form.validate('email')
    await vi.waitFor(() => expect(form.errors).toEqual({ email: 'email failed' }))

    expect(server.requests).toEqual([])
  })

  it('sends fields without browser rules to the server, with every touched field, since their rules may read any of them', async () => {
    const form = precognitive()
    await learnRules(form)
    form.items = [{ sku: 'abc' }]
    form.validate('items.0.sku')
    await vi.waitFor(() => expect(server.requests).toEqual([{ method: 'post', url: '/users', only: 'items.0.sku,age' }]))
  })

  it('treats an empty list of rules as no rules, so a field named length is asked about every time', async () => {
    // PHP writes an empty array as [], which has a length of its own.
    server = fakeServer({ 'post /boxes': [] as never })
    server.failWith({ length: ['The length field is required.'] })
    const check = (sized: boolean) => client.post('/boxes', { sized, length: null }, { validate: ['length'] }).catch(() => null)
    await check(true)
    server.failWith({})
    await check(false)

    expect(server.requests.map((request) => request.only)).toEqual(['length', 'length'])
  })

  // A set of rules with the keys 0, 1 and so on has no keys left in PHP's JSON either.
  it('reads rules that PHP wrote as a list, as for fields named 0 and 1', async () => {
    server = fakeServer({ 'post /rows': [field([['required']]), field([['required']])] as never })
    const check = (first: string) =>
      client.post('/rows', { 0: first, 1: 'b' }, { validate: ['0'] }).catch((error: HttpResponseError) => error.response.data.errors)
    await check('a')

    expect(await check('')).toEqual({ 0: ['required failed'] })
    expect(server.requests).toHaveLength(1)
  })

  it('asks the server every time about fields missing from the rules', async () => {
    const check = () => client.post('/users', { items: [{ sku: 'abc' }] }, { validate: ['items.0.sku'] }).catch(() => null)
    await check()
    await check()

    expect(server.requests).toEqual([
      { method: 'post', url: '/users', only: 'items.0.sku', rules: true },
      { method: 'post', url: '/users', only: 'items.0.sku' },
    ])
  })

  // Laravel drops the rules of the fields it isn't sent, and required_unless:is_private,true reads
  // whether is_private has the boolean rule, so such a field's answer is left to plain Precognition.
  describe('a field whose rules read another field', () => {
    const rules = {
      is_private: field([['boolean']]),
      vat: field([], { server: true, depends: ['is_private'] }),
      name: field([['required']]),
    }
    const check = (data: Record<string, unknown>, validate: string[], shown: unknown[] = []) =>
      client.post('/accounts', data, { validate, onValidationError: (response) => void shown.push(response.data.errors) })

    it('sends the whole check to the server every time, with every touched field, as plain Precognition', async () => {
      server = fakeServer({ 'post /accounts': rules })
      const data = { is_private: '1', vat: '', name: 'Ana' }
      await check(data, ['name'])
      await check(data, ['name', 'vat'])
      await check(data, ['name', 'vat'])
      await check(data, ['name', 'vat', 'is_private'])

      expect(server.requests).toEqual([
        { method: 'post', url: '/accounts', only: 'name', rules: true },
        { method: 'post', url: '/accounts', only: 'name,vat' },
        { method: 'post', url: '/accounts', only: 'name,vat' },
        { method: 'post', url: '/accounts', only: 'name,vat,is_private' },
      ])
    })

    it("shows the server's answer for every touched field then, a field that fails here included", async () => {
      server = fakeServer({ 'post /accounts': rules })
      const shown: unknown[] = []
      await check({ is_private: '1', vat: '', name: 'Ana' }, ['name'])
      server.failWith({ name: ['The name field is required.'], vat: ['The vat field is required.'] })
      await check({ is_private: '1', vat: '', name: '' }, ['name', 'vat'], shown)

      expect(server.requests.map((request) => request.only)).toEqual(['name', 'name,vat'])
      expect(shown).toEqual([{ name: ['The name field is required.'], vat: ['The vat field is required.'] }])
    })

    it("doesn't remember its answer when it's the only field sent", async () => {
      server = fakeServer({ 'post /accounts': rules })
      const data = { is_private: '1', vat: 'DE1', name: 'Ana' }
      await check(data, ['vat'])
      await check(data, ['vat'])

      expect(server.requests.map((request) => request.only)).toEqual(['vat', 'vat'])
    })

    it("sends the whole check while a name with a * is touched, and doesn't reuse an older answer after", async () => {
      server = fakeServer({ 'post /accounts': { 'prefs.x': field([['boolean']]), vat: field([], { server: true }) } })
      const shown: unknown[] = []
      const data = { prefs: { x: '1' }, vat: 'DE1' }
      await check(data, ['vat'], shown)
      server.failWith({ vat: ['The vat has already been taken.'] })
      await check(data, ['vat', 'prefs.*'], shown)
      await check(data, ['vat'], shown)

      expect(server.requests.map((request) => request.only)).toEqual(['vat', 'vat,prefs.*', 'vat'])
      expect(shown).toEqual(Array(2).fill({ vat: ['The vat has already been taken.'] }))
    })

    it("doesn't reuse an older answer after a check without a list of fields, or with only a * name", async () => {
      server = fakeServer({ 'post /accounts': { 'prefs.x': field([['boolean']]), vat: field([], { server: true }) } })
      const shown: unknown[] = []
      const data = { prefs: { x: '1' }, vat: 'DE1' }
      await check(data, ['vat'], shown)
      server.failWith({ vat: ['The vat has already been taken.'] })
      await client.post('/accounts', data).catch(() => null)
      await check(data, ['vat'], shown)
      server.failWith({})
      await check(data, ['prefs.*'], shown)
      await check(data, ['vat'], shown)

      expect(server.requests.map((request) => request.only)).toEqual(['vat', undefined, 'vat', 'prefs.*', 'vat'])
      expect(shown).toEqual([{ vat: ['The vat has already been taken.'] }])
    })

    it("doesn't remember a form's first answer when it came with a * name touched", async () => {
      server = fakeServer({ 'post /accounts': { vat: field([], { server: true }) } })
      const data = { prefs: { x: '1' }, vat: 'DE1' }
      await check(data, ['vat', 'prefs.*'])
      await check(data, ['vat'])

      expect(server.requests.map((request) => request.only)).toEqual(['vat,prefs.*', 'vat'])
    })
  })

  describe('rules that vary with the input', () => {
    // Like 'vat' => [$this->type === 'business' ? 'required' : 'nullable'].
    const rulesFor = (type: string) => ({
      'post /companies': {
        type: field([['required']], { varies: true }),
        vat: field(type === 'business' ? [['required'], ['max', ['5']]] : [['max', ['5']]], { nullable: type !== 'business', varies: true }),
      },
    })
    const shown: unknown[] = []
    const check = (data: { type: string; vat: string }) =>
      client.post('/companies', data, { validate: ['type', 'vat'], onValidationError: (response) => void shown.push(response.data.errors) })

    it("fetches the rules again when a field fails here, and doesn't show an error Laravel wouldn't", async () => {
      const rules = rulesFor('business')
      server = fakeServer(rules)
      shown.length = 0
      await check({ type: 'business', vat: 'X1' })
      await check({ type: 'business', vat: 'X2' })
      expect(server.requests).toHaveLength(1)

      Object.assign(rules, rulesFor('personal'))
      await check({ type: 'personal', vat: '' })
      expect(shown).toEqual([])
      expect(server.requests).toEqual(Array(2).fill({ method: 'post', url: '/companies', only: 'type,vat', rules: true }))

      // The new rules let it through here.
      await check({ type: 'personal', vat: '' })
      expect(server.requests).toHaveLength(2)
    })

    it("shows the server's error when it fails there too", async () => {
      server = fakeServer(rulesFor('business'))
      shown.length = 0
      await check({ type: 'business', vat: 'X1' })
      server.failWith({ vat: ['The vat field is required.'] })
      await check({ type: 'business', vat: '' })

      expect(shown).toEqual([{ vat: ['The vat field is required.'] }])
    })
  })

  it("asks the server every time about a fresh field, since its answer can change on its own", async () => {
    server = fakeServer({ 'post /slots': { slot: field([], { server: true, fresh: true }) } })
    for (let i = 0; i < 3; i++) await client.post('/slots', { slot: 'a' }, { validate: ['slot'] }).catch(() => null)

    expect(server.requests).toEqual([
      { method: 'post', url: '/slots', only: 'slot', rules: true },
      { method: 'post', url: '/slots', only: 'slot' },
      { method: 'post', url: '/slots', only: 'slot' },
    ])
  })

  it("doesn't let the late answer of a check with a signal of its own replace a newer one", async () => {
    const requests: string[] = []
    let release = () => {}
    let taken = false
    client.useHttpClient({
      request: async (config) => {
        const asked = config.headers?.['Precognition-Rules'] === '2'
        const free = !taken
        requests.push(`${config.headers?.['Precognition-Validate-Only']}${asked ? ' with rules' : ''}`)
        if (requests.length === 2) await new Promise<void>((resolve) => (release = resolve))
        const headers = { precognition: 'true', ...(asked ? { 'precognition-rules': '2' } : {}) }
        if (!free) throw new HttpResponseError({ status: 422, data: { errors: { email: ['The email has already been taken.'] } }, headers })
        const rules = { email: field([], { server: true }), name: field([['required']]) }
        return asked ? { status: 200, data: { rules }, headers: { ...headers, 'precognition-success': 'true' } } : { status: 204, data: '', headers: { ...headers, 'precognition-success': 'true' } }
      },
    })
    const data = { email: 'a@example.com', name: 'Ana' }
    const shown: unknown[] = []
    const check = (config = {}) => client.post('/emails', data, { validate: ['email'], ...config, onValidationError: (response) => void shown.push(response.data.errors) })
    await client.post('/emails', data, { validate: ['name'] })
    const late = check({ signal: new AbortController().signal })
    await new Promise((resolve) => setTimeout(resolve, 0))
    taken = true
    await check()
    release()
    await late
    await check()

    // With the late pass cached, the last check would send nothing and show no error.
    expect(requests).toEqual(['name with rules', 'email', 'email', 'email'])
    expect(shown).toEqual(Array(2).fill({ email: ['The email has already been taken.'] }))
  })

  it("doesn't call onSuccess when the server passes but a field failed here", async () => {
    await client.post('/users', { name: 'Taylor', email: 'a@example.com' }, { validate: ['email'] })
    const onSuccess = vi.fn()
    const onValidationError = vi.fn(() => 'handled')

    await client.post('/users', { name: '', email: 'b@example.com' }, { validate: ['name', 'email'], onSuccess, onValidationError })

    expect(server.requests.at(-1)).toEqual({ method: 'post', url: '/users', only: 'email' })
    expect(onValidationError).toHaveBeenCalledOnce()
    expect(onSuccess).not.toHaveBeenCalled()
  })

  it('resolves with what onValidationError returned when the server passes but a field failed here, as after a 422', async () => {
    await client.post('/users', { name: 'Taylor', email: 'a@example.com' }, { validate: ['email'] })
    const check = (email: string, onValidationError: () => unknown) =>
      client.post('/users', { name: '', email }, { validate: ['name', 'email'], onValidationError })

    expect(await check('b@example.com', () => undefined)).toBeUndefined()
    expect(await check('c@example.com', async () => undefined)).toBeUndefined()
    expect(await check('d@example.com', () => 'handled')).toBe('handled')
    expect(server.requests).toHaveLength(4)
  })

  it("waits for a promise the app's onFinish returns and rejects when it does, as laravel-precognition does", async () => {
    const order: string[] = []
    const slow = () => new Promise<void>((resolve) => setTimeout(() => resolve(void order.push('finished')), 5))
    const check = (email: string, onFinish: () => Promise<void>) =>
      client.post('/users', { name: 'Ana', email }, { validate: ['name', 'email'], onFinish })
    await check('a@example.com', slow)
    order.push('first returned')
    await check('b@example.com', slow)
    order.push('second returned')

    expect(order).toEqual(['finished', 'first returned', 'finished', 'second returned'])
    await expect(check('c@example.com', () => Promise.reject(new Error('The app threw.')))).rejects.toThrow('The app threw.')
    expect(server.requests.map((request) => request.only)).toEqual(['name,email', 'email', 'email'])
  })

  // An error bag with the keys 0, 1 and so on has no keys left in PHP's JSON.
  it('shows the errors of a 422 that PHP wrote as a list, as for a field named 0', async () => {
    server = fakeServer({ 'post /rows': { 0: field([], { server: true }), name: field([['required']]) } })
    server.failWith({ 0: ['Taken.'] })
    const shown: unknown[] = []
    const check = (validate: string[]) =>
      client.post('/rows', { 0: 'a', name: 'Ana' }, { validate, onValidationError: (response) => void shown.push(response.data.errors) })
    await check(['name'])
    await check(['name', '0'])
    await check(['name', '0'])

    expect(shown).toEqual(Array(2).fill({ 0: ['Taken.'] }))
    expect(server.requests.map((request) => request.only)).toEqual(['name', '0', '0'])
  })

  it('fetches the rules again and drops remembered answers after forgetPrecognitionPlus()', async () => {
    const check = () => client.post('/users', { name: 'Taylor', email: 'a@example.com' }, { validate: ['email'] }).catch(() => null)
    await check()
    await check()
    forgetPrecognitionPlus()
    await check()

    expect(server.requests).toEqual([
      { method: 'post', url: '/users', only: 'email', rules: true },
      { method: 'post', url: '/users', only: 'email', rules: true },
    ])
  })

  it("doesn't remember an answer that arrives after forgetPrecognitionPlus()", async () => {
    server = fakeServer({ 'post /bio': { bio: field([], { server: true }), title: field([], { server: true }) } })
    const check = (bio: string, validate: string) => client.post('/bio', { bio, title: 'x' }, { validate: [validate] }).catch(() => null)
    await check('a', 'bio')
    const late = check('b', 'bio')
    forgetPrecognitionPlus()
    await late
    // Fetch the rules again through title, so bio's next check would reuse a kept answer.
    await check('b', 'title')
    await check('b', 'bio')

    expect(server.requests).toEqual([
      { method: 'post', url: '/bio', only: 'bio', rules: true },
      { method: 'post', url: '/bio', only: 'bio' },
      { method: 'post', url: '/bio', only: 'title', rules: true },
      { method: 'post', url: '/bio', only: 'bio' },
    ])
  })

  it('keeps working when the data holds a BigInt', async () => {
    await client.post('/users', { name: 'Taylor', views: 5n }, { validate: ['name'] }).catch(() => null)
    await client.post('/users', { name: 'Way too long name', views: 5n }, { validate: ['name'] }).catch(() => null)

    expect(server.requests).toEqual([
      { method: 'post', url: '/users', only: 'name', rules: true },
      { method: 'post', url: '/users', only: 'name' },
    ])
  })

  it("asks the server again about a failure, since it may have gone stale", async () => {
    // What PHP builds for Rule::requiredIf($this->type === 'business'), a server field that reads nothing else.
    server = fakeServer({ 'post /accounts': { type: field([['required']]), vat: field([], { server: true }) } })
    const check = (type: string) =>
      client.post('/accounts', { type, vat: '' }, { validate: ['type', 'vat'] }).then(() => null, (error: HttpResponseError) => error.response.data.errors)
    await client.post('/accounts', { type: 'business', vat: '' }, { validate: ['type'] })
    server.failWith({ vat: ['The vat field is required.'] })
    expect(await check('business')).toEqual({ vat: ['The vat field is required.'] })
    server.failWith({})

    expect(await check('personal')).toBeNull()
    expect(server.requests.map((request) => request.only)).toEqual(['type', 'vat', 'vat'])
  })

  it('asks the server again when a value that failed comes back, like a name that was taken', async () => {
    server = fakeServer({ 'post /accounts': { name: field([['required']], { server: true }) } })
    const check = (name: string) =>
      client.post('/accounts', { name }, { validate: ['name'] }).then(() => null, (error: HttpResponseError) => error.response.data.errors)
    await check('free')
    server.failWith({ name: ['The name has already been taken.'] })
    expect(await check('abc')).toEqual({ name: ['The name has already been taken.'] })
    server.failWith({})
    expect(await check('')).toEqual({ name: ['required failed'] })

    expect(await check('abc')).toBeNull()
    // The pass free had went with the 422, so it asks again too.
    expect(await check('free')).toBeNull()
    expect(await check('free')).toBeNull()
    expect(server.requests.map((request) => request.only)).toEqual(['name', 'name', 'name', 'name'])
  })

  it('asks the server again when a field goes from null to missing', async () => {
    server = fakeServer({ 'post /bio': { bio: field([], { server: true }) } })
    await client.post('/bio', { bio: null }, { validate: ['bio'] }).catch(() => null)
    await client.post('/bio', { bio: null }, { validate: ['bio'] }).catch(() => null)
    await client.post('/bio', {}, { validate: ['bio'] }).catch(() => null)

    expect(server.requests).toEqual([
      { method: 'post', url: '/bio', only: 'bio', rules: true },
      { method: 'post', url: '/bio', only: 'bio' },
    ])
  })

  it("doesn't cache answers for values over 10,000 characters", async () => {
    server = fakeServer({ 'post /bio': { bio: field([], { server: true }) } })
    const long = 'a'.repeat(10_001)
    for (const bio of [long, long, 'b', 'b']) await client.post('/bio', { bio }, { validate: ['bio'] }).catch(() => null)

    expect(server.requests.map((request) => request.only)).toEqual(['bio', 'bio', 'bio'])
  })

  it('fetches the rules again after an Inertia visit, even to the same page', async () => {
    navigate('/bio')
    server = fakeServer({ 'post /bio': { bio: field([['max', ['3']]], { server: true }) } })
    await client.post('/bio', { bio: 'ab' }, { validate: ['bio'] }).catch(() => null)
    navigate('/bio')
    await client.post('/bio', { bio: 'ab' }, { validate: ['bio'] }).catch(() => null)
    await client.post('/bio', { bio: 'abcd' }, { validate: ['bio'] }).catch(() => null)

    expect(server.requests).toEqual([
      { method: 'post', url: '/bio', only: 'bio', rules: true },
      { method: 'post', url: '/bio', only: 'bio', rules: true },
    ])
  })

  it('keeps rules and answers through polls, partial reloads and prefetches', async () => {
    server = fakeServer({ 'post /bio': { bio: field([], { server: true }) } })
    const check = () => client.post('/bio', { bio: 'ab' }, { validate: ['bio'] }).catch(() => null)
    const finish = (visit: Record<string, unknown>) => {
      const detail = { visit: { only: [], except: [], reset: [], prefetch: false, ...visit } }
      for (const name of ['inertia:start', 'inertia:finish']) document.dispatchEvent(new CustomEvent(name, { detail }))
    }
    await check()

    // usePoll() without only reloads every prop, and still marks the visit as a poll. On a page from
    // router.query(), polls and reloads use QUERY.
    finish({ method: 'get', poll: true })
    finish({ method: 'get', only: ['notifications'] })
    finish({ method: 'get', except: ['user'] })
    finish({ method: 'get', reset: ['feed'] })
    finish({ method: 'query', poll: true })
    finish({ method: 'query', only: ['results'] })
    // Inertia clears a prefetch's flag before the visit finishes.
    const prefetch = { method: 'get', only: [], except: [], reset: [], prefetch: true }
    document.dispatchEvent(new CustomEvent('inertia:start', { detail: { visit: prefetch } }))
    document.dispatchEvent(new CustomEvent('inertia:prefetching', { detail: { visit: prefetch } }))
    prefetch.prefetch = false
    document.dispatchEvent(new CustomEvent('inertia:finish', { detail: { visit: prefetch } }))
    await check()
    expect(server.requests).toHaveLength(1)

    // A submit that redirects back, even a partial one, and a full visit still forget.
    for (const visit of [{ method: 'post', only: ['errors'] }, { method: 'get' }, { method: 'query' }]) {
      finish(visit)
      await check()
    }
    expect(server.requests).toHaveLength(4)
    expect(server.requests.slice(1).every((request) => request.rules)).toBe(true)
  })

  it('ignores responses that arrive after a visit finished', async () => {
    server = fakeServer({ 'post /bio': { bio: field([], { server: true }) } })
    const check = () => client.post('/bio', { bio: 'ab' }, { validate: ['bio'] }).catch(() => null)
    const first = check()
    document.dispatchEvent(new CustomEvent('inertia:finish'))
    await first
    await check()
    await check()

    expect(server.requests).toEqual([
      { method: 'post', url: '/bio', only: 'bio', rules: true },
      { method: 'post', url: '/bio', only: 'bio', rules: true },
    ])
  })

  it.each([
    [
      'the first request after a visit',
      async () => {
        navigate('/bio')
        await client.post('/bio', { bio: 'c' }, { validate: ['bio'] })
      },
    ],
    ['a request with a file', () => client.post('/bio', { bio: 'c', avatar: new File(['a'], 'a.jpg') }, { validate: ['bio'] })],
    ['a submit', () => client.post('/bio', { bio: 'c' }, { precognitive: false })],
  ])('cancels a pending check when %s goes out', async (_, next) => {
    const signals: Array<AbortSignal | undefined> = []
    client.useHttpClient({
      request: async (config) => {
        signals.push(config.signal)
        // The first check after the rules arrive is still pending.
        if (signals.length === 2) return new Promise(() => {})
        const rules = config.headers?.['Precognition-Rules'] === '2'
        const headers = { precognition: 'true', 'precognition-success': 'true', 'precognition-rules': '2' }
        return rules ? { status: 200, data: { rules: { bio: field([], { server: true }) } }, headers } : { status: 204, data: '', headers }
      },
    })
    await client.post('/bio', { bio: 'a' }, { validate: ['bio'] })
    void client.post('/bio', { bio: 'b' }, { validate: ['bio'] })
    await next()

    expect(signals).toHaveLength(3)
    expect(signals[1]?.aborted).toBe(true)
  })

  it.each([
    ['one with a file', () => client.post('/bio', { bio: 'b', avatar: new File(['a'], 'a.jpg') }, { validate: ['bio'] })],
    ['one that validates every field', () => client.post('/bio', { bio: 'b' })],
  ])('cancels a pending plain Precognition check, like %s, when the next check is answered here', async (_, pending) => {
    const signals: Array<AbortSignal | undefined> = []
    client.useHttpClient({
      request: async (config) => {
        signals.push(config.signal)
        if (signals.length === 2) return new Promise(() => {})
        const headers = { precognition: 'true', 'precognition-success': 'true', 'precognition-rules': '2' }
        return { status: 200, data: { rules: { bio: field([['max', ['3']]]) } }, headers }
      },
    })
    await client.post('/bio', { bio: 'a' }, { validate: ['bio'] })
    void pending()
    await client.post('/bio', { bio: 'c' }, { validate: ['bio'] })

    expect(signals).toHaveLength(2)
    expect(signals[1]?.aborted).toBe(true)
  })

  it('asks the server again after any visit finishes and after a submit', async () => {
    server = fakeServer({ 'post /bio': { bio: field([], { server: true }) } })
    const check = () => client.post('/bio', { bio: 'ab' }, { validate: ['bio'] }).catch(() => null)
    await check()
    await check()
    // Inertia sends no inertia:navigate for a visit that comes back to the same page.
    document.dispatchEvent(new CustomEvent('inertia:finish'))
    await check()
    await client.post('/bio', { bio: 'ab' }, { precognitive: false }).catch(() => null)
    await check()

    expect(server.requests).toEqual([
      { method: 'post', url: '/bio', only: 'bio', rules: true },
      { method: 'post', url: '/bio', only: 'bio', rules: true },
      { method: 'post', url: '/bio', only: undefined },
      { method: 'post', url: '/bio', only: 'bio', rules: true },
    ])
  })

  it("asks the server again in a check made from a submit's own onSuccess", async () => {
    server = fakeServer({ 'post /bio': { bio: field([], { server: true }) } })
    const check = () => client.post('/bio', { bio: 'ab' }, { validate: ['bio'] })
    await check()
    await check()
    await client.post('/bio', { bio: 'ab' }, { precognitive: false, onSuccess: check })

    expect(server.requests.map((request) => request.only)).toEqual(['bio', undefined, 'bio'])
  })

  // Inertia runs a visit's onSuccess between inertia:start and inertia:finish.
  it("asks the server again in a check made from an Inertia submit's own onSuccess", async () => {
    server = fakeServer({ 'post /bio': { bio: field([], { server: true }) } })
    const check = () => client.post('/bio', { bio: 'ab' }, { validate: ['bio'] })
    const visit = { method: 'post', only: [], except: [], reset: [], prefetch: false }
    await check()
    document.dispatchEvent(new CustomEvent('inertia:start', { detail: { visit } }))
    await check()
    document.dispatchEvent(new CustomEvent('inertia:finish', { detail: { visit } }))

    expect(server.requests.map((request) => request.rules)).toEqual([true, true])
  })

  it('caches rules and answers per URL, query string included', async () => {
    const invite = { role: field([], { server: true }) }
    server = fakeServer({ 'post /invite?team=1': invite, 'post /invite?team=2': invite })
    const check = (url: string) => client.post(url, { role: 'admin' }, { validate: ['role'] }).catch(() => null)
    await check('/invite?team=1')
    await check('/invite?team=1')
    await check('/invite?team=2')

    expect(server.requests).toEqual([
      { method: 'post', url: '/invite?team=1', only: 'role', rules: true },
      { method: 'post', url: '/invite?team=2', only: 'role', rules: true },
    ])
  })

  it('resolves relative URLs against the page', async () => {
    server = fakeServer({ 'post basic': { bio: field([['max', ['3']]]) } })
    const check = async (page: string) => {
      history.pushState({}, '', page)
      await client.post('basic', { bio: 'ab' }, { validate: ['bio'] })
    }
    await check('/v/')
    await check('/v/lists/')
    await check('/v/lists/')
    history.pushState({}, '', '/')

    expect(server.requests).toEqual([
      { method: 'post', url: 'basic', only: 'bio', rules: true },
      { method: 'post', url: 'basic', only: 'bio', rules: true },
    ])
  })

  it('caches rules per routed method, which _method can change', async () => {
    server = fakeServer({ 'post /items': { name: field([['max', ['3']]]) } })
    const check = (data: Record<string, unknown>) => client.post('/items', { name: 'ab', ...data }, { validate: ['name'] })
    await check({ _method: 'put' })
    await check({ _method: 'PUT' })
    await check({ _method: 'delete' })
    await check({})

    expect(server.requests).toEqual([
      { method: 'post', url: '/items', only: 'name', rules: true },
      { method: 'post', url: '/items', only: 'name', rules: true },
      { method: 'post', url: '/items', only: 'name', rules: true },
    ])
  })

  it('treats an empty message as a failure', async () => {
    server = fakeServer({ 'post /users': { name: field([['required', [], { message: '' }]]) } })
    let errors: object = {}
    const config = { validate: ['name'], onValidationError: (response: { data: { errors: object } }) => void (errors = response.data.errors) }
    await client.post('/users', { name: 'Taylor' }, config as never).catch(() => null)
    await client.post('/users', { name: '' }, config as never).catch(() => null)

    expect(errors).toEqual({ name: [''] })
    expect(server.requests).toHaveLength(1)
  })

  it("doesn't cache the first answer when the data can't be serialized", async () => {
    server.failWith({ email: ['The email field is required.'] })
    await client.post('/users', { email: 'a@b.c', views: 5n }, { validate: ['email'] }).catch(() => null)
    server.failWith({})
    await client.post('/users', { email: 'a@b.c', views: 5 }, { validate: ['email'] }).catch(() => null)

    expect(server.requests).toEqual([
      { method: 'post', url: '/users', only: 'email', rules: true },
      { method: 'post', url: '/users', only: 'email' },
    ])
  })

  it('asks the server every time about names with an escaped dot', async () => {
    server = fakeServer({ 'post /dots': { 'a\\.b': field([], { server: true }) } })
    const check = () => client.post('/dots', { 'a.b': 'one' }, { validate: ['a\\.b'] }).catch(() => null)
    await check()
    await check()

    expect(server.requests).toEqual([
      { method: 'post', url: '/dots', only: 'a\\.b', rules: true },
      { method: 'post', url: '/dots', only: 'a\\.b' },
    ])
  })

  it('checks a thousand server fields quickly', async () => {
    const names = Array.from({ length: 1000 }, (_, i) => `f${i}`)
    server = fakeServer({ 'post /many': Object.fromEntries(names.map((name) => [name, field([], { server: true })])) })
    const data = Object.fromEntries(names.map((name) => [name, 'x']))
    await client.post('/many', data, { validate: names }).catch(() => null)
    const start = performance.now()
    await client.post('/many', data, { validate: names }).catch(() => null)

    expect(performance.now() - start).toBeLessThan(100)
    expect(server.requests).toHaveLength(2)
  })

  it('caches answers by what JSON sends, so boxed numbers match plain ones', async () => {
    server = fakeServer({ 'post /qty': { qty: field([], { server: true }) } })
    await client.post('/qty', { qty: new Number(5) }, { validate: ['qty'] }).catch(() => null)
    await client.post('/qty', { qty: new Number(6) }, { validate: ['qty'] }).catch(() => null)

    expect(server.requests).toHaveLength(2)
  })

  it("leaves data it can't walk, like a cycle, to plain Precognition", async () => {
    const data: Record<string, unknown> = { name: 'Way too long name' }
    data.self = data
    await client.post('/users', data, { validate: ['name'] }).catch(() => null)
    await client.post('/users', data, { validate: ['name'] }).catch(() => null)

    expect(server.requests).toEqual([
      { method: 'post', url: '/users', only: 'name' },
      { method: 'post', url: '/users', only: 'name' },
    ])
  })

  it('keeps the errors of a field named __proto__', async () => {
    server = fakeServer({ 'post /odd': JSON.parse('{"__proto__": {"rules": [], "server": true, "nullable": false, "type": "string"}}') })
    server.failWith(JSON.parse('{"__proto__": ["Odd."]}'))
    let errors: object = {}
    const config = { validate: ['__proto__'], onValidationError: (response: { data: { errors: object } }) => void (errors = response.data.errors) }
    await client.post('/odd', {}, config as never).catch(() => null)
    errors = {}
    await client.post('/odd', {}, config as never).catch(() => null)

    // A failure isn't cached, so the second check asks again.
    expect(server.requests).toHaveLength(2)
    expect(Object.hasOwn(errors, '__proto__')).toBe(true)

    // Data with a key named __proto__ goes to the server every time, and keeps its errors too.
    errors = {}
    await client.post('/odd', JSON.parse('{"__proto__": "x"}'), config as never).catch(() => null)
    expect(server.requests).toHaveLength(3)
    expect(Object.hasOwn(errors, '__proto__')).toBe(true)
  })

  it('behaves like plain Precognition when the server sends no rules', async () => {
    const form = useForm('post', '/elsewhere', { title: '' }).setValidationTimeout(1)
    form.title = 'Hello'
    form.validate('title')
    await vi.waitFor(() => expect(form.valid('title')).toBe(true))
    form.title = 'Hello again'
    form.validate('title')
    await vi.waitFor(() => expect(server.requests).toHaveLength(2))

    expect(server.requests).toEqual([
      { method: 'post', url: '/elsewhere', only: 'title', rules: true },
      { method: 'post', url: '/elsewhere', only: 'title' },
    ])
  })

  it("doesn't take rules from a response without the rules header, like an app's own rules key", async () => {
    const asked: unknown[] = []
    client.useHttpClient({
      request: async (config) => {
        asked.push(config.headers?.['Precognition-Rules'])
        const data = { errors: { bio: ['Taken.'] }, rules: { bio: field([['max', ['3']]]) } }
        throw new HttpResponseError({ status: 422, data, headers: { precognition: 'true' } })
      },
    })
    await client.post('/bio', { bio: 'a' }, { validate: ['bio'] }).catch(() => null)
    await client.post('/bio', { bio: 'abcd' }, { validate: ['bio'] }).catch(() => null)

    expect(asked).toEqual(['2', undefined])
  })

  it("doesn't remember answers from a 422 without errors, like abort(422)", async () => {
    let requests = 0
    client.useHttpClient({
      request: async (config) => {
        requests++
        const asked = config.headers?.['Precognition-Rules'] === '2'
        const data = { message: 'Slow down.', ...(asked ? { rules: { bio: field([], { server: true }) } } : {}) }
        throw new HttpResponseError({ status: 422, data, headers: { precognition: 'true', ...(asked ? { 'precognition-rules': '2' } : {}) } })
      },
    })
    const check = () => client.post('/bio', { bio: 'a' }, { validate: ['bio'] }).catch(() => null)
    await check()
    await check()
    await check()

    expect(requests).toBe(3)
  })

  it("doesn't remember answers from a 422 for a field it wasn't sent, like a captcha middleware checks first", async () => {
    let requests = 0
    client.useHttpClient({
      request: async (config) => {
        requests++
        if (config.headers?.['Precognition-Rules'] === '2') {
          const headers = { precognition: 'true', 'precognition-rules': '2', 'precognition-success': 'true' }
          return { status: 200, data: { rules: { bio: field([], { server: true }) } }, headers }
        }
        throw new HttpResponseError({ status: 422, data: { errors: { captcha: ['Try again.'] } }, headers: { precognition: 'true' } })
      },
    })
    const shown: unknown[] = []
    const check = (bio: string) =>
      client.post('/bio', { bio }, { validate: ['bio'], onValidationError: (response) => shown.push(response.data.errors) }).catch(() => null)
    await check('a')
    await check('ab')
    await check('ab')

    expect(requests).toBe(3)
    expect(shown).toEqual([{ captcha: ['Try again.'] }, { captcha: ['Try again.'] }])
  })

  it('asks for the rules again after middleware turns away the first check with a 422', async () => {
    let captcha = true
    const asked: boolean[] = []
    client.useHttpClient({
      request: async (config) => {
        const rules = config.headers?.['Precognition-Rules'] === '2'
        asked.push(rules)
        if (captcha) throw new HttpResponseError({ status: 422, data: { errors: { captcha: ['Try again.'] } }, headers: { precognition: 'true' } })
        const headers = { precognition: 'true', 'precognition-success': 'true', ...(rules ? { 'precognition-rules': '2' } : {}) }
        return rules ? { status: 200, data: { rules: { bio: field([['max', ['3']]]) } }, headers } : { status: 204, data: '', headers }
      },
    })
    const check = (bio: string) => client.post('/bio', { bio }, { validate: ['bio'] }).catch(() => null)
    await check('a')
    captcha = false
    await check('ab')
    await check('abcd')

    expect(asked).toEqual([true, true])
  })

  it("doesn't remember the error a rule gave another field by name", async () => {
    // a's rule fails b while a is x, like $fail('b', ...) in a closure, so a asks every time.
    const rules = { a: field([], { server: true, fresh: true }), b: field([], { server: true }) }
    const sent: string[] = []
    client.useHttpClient({
      request: async (config) => {
        const asked = config.headers?.['Precognition-Rules'] === '2'
        const only = String(config.headers?.['Precognition-Validate-Only'])
        sent.push(only)
        const headers = { precognition: 'true', ...(asked ? { 'precognition-rules': '2' } : {}) }
        if (only.split(',').includes('a') && (config.data as { a: string }).a === 'x') {
          throw new HttpResponseError({ status: 422, data: { errors: { b: ['Clashes with a.'] }, ...(asked ? { rules } : {}) }, headers })
        }
        const success = { ...headers, 'precognition-success': 'true' }
        return asked ? { status: 200, data: { rules }, headers: success } : { status: 204, data: '', headers: success }
      },
    })
    const shown: unknown[] = []
    const check = (a: string) =>
      client
        .post('/pair', { a, b: 'same' }, { validate: ['a', 'b'], onValidationError: (response) => void shown.push(response.data.errors), onPrecognitionSuccess: () => void shown.push({}) })
        .catch(() => null)
    await check('x')
    await check('y')

    expect(sent).toEqual(['a,b', 'a,b'])
    expect(shown).toEqual([{ b: ['Clashes with a.'] }, {}])
  })

  it('stops asking for the rules when a 422 without them is about a key that a * in the sent name covers', async () => {
    const asked: boolean[] = []
    client.useHttpClient({
      request: async (config) => {
        asked.push(config.headers?.['Precognition-Rules'] === '2')
        throw new HttpResponseError({ status: 422, data: { errors: { 'items.0.sku': ['Taken.'] } }, headers: { precognition: 'true' } })
      },
    })
    const check = () => client.post('/orders', { items: [{ sku: 'a' }] }, { validate: ['items.*.sku'] }).catch(() => null)
    await check()
    await check()

    expect(asked).toEqual([true, false])
  })

  it('stops asking for the rules when a 422 without them is about a field with an escaped dot', async () => {
    const asked: boolean[] = []
    client.useHttpClient({
      request: async (config) => {
        asked.push(config.headers?.['Precognition-Rules'] === '2')
        // Laravel reports the rule key a\.b as a.b.
        throw new HttpResponseError({ status: 422, data: { errors: { 'a.b': ['Taken.'] } }, headers: { precognition: 'true' } })
      },
    })
    const check = () => client.post('/dots', { 'a.b': 'x' }, { validate: ['a\\.b'] }).catch(() => null)
    await check()
    await check()

    expect(asked).toEqual([true, false])
  })

  it("lets what an app's onBefore throws through, without running it again", async () => {
    await client.post('/users', { name: 'Ana' }, { validate: ['name'] })
    server.requests.length = 0
    let calls = 0
    const onBefore = () => {
      calls++
      if (calls === 1) throw new Error('The app threw.')
      return true
    }

    expect(() => client.post('/users', { name: 'Ana', email: 'ana@example.com' }, { validate: ['name', 'email'], onBefore })).toThrow('The app threw.')
    expect(calls).toBe(1)
    expect(server.requests).toEqual([])
  })

  it("throws what an app's onBefore or onStart throws when the browser answers the check itself", async () => {
    await client.post('/users', { name: 'Ana' }, { validate: ['name'] })
    server.requests.length = 0
    const thrower = () => {
      throw new Error('The app threw.')
    }

    expect(() => client.post('/users', { name: 'Ana' }, { validate: ['name'], onBefore: thrower })).toThrow('The app threw.')
    expect(() => client.post('/users', { name: '' }, { validate: ['name'], onStart: thrower })).toThrow('The app threw.')
    expect(server.requests).toEqual([])
  })

  it('rejects, and still finishes, when a later callback throws in a check the browser answers itself', async () => {
    await client.post('/users', { name: 'Ana' }, { validate: ['name'] })
    const onFinish = vi.fn()
    const onValidationError = () => {
      throw new Error('The app threw.')
    }

    await expect(client.post('/users', { name: '' }, { validate: ['name'], onValidationError, onFinish })).rejects.toThrow('The app threw.')
    expect(onFinish).toHaveBeenCalledOnce()
  })

  it('runs the other callbacks of a check the browser answers itself after the call has returned, as when the server answers', async () => {
    await client.post('/users', { name: 'Ana' }, { validate: ['name'] })
    const order: string[] = []
    const config = {
      validate: ['name'],
      onStart: () => void order.push('start'),
      onPrecognitionSuccess: () => void order.push('success'),
      onValidationError: () => void order.push('error'),
      onFinish: () => void order.push('finish'),
    }

    const failing = client.post('/users', { name: '' }, config)
    order.push('returned')
    await failing
    const passing = client.post('/users', { name: 'Ana' }, config)
    order.push('returned')
    await passing

    expect(order).toEqual(['start', 'returned', 'error', 'finish', 'start', 'returned', 'success', 'finish'])
    expect(server.requests).toHaveLength(1)
  })

  it('hands onSuccess what onPrecognitionSuccess resolved with, even nothing, in a check the browser answers itself', async () => {
    await client.post('/users', { name: 'Ana' }, { validate: ['name'] })
    const onSuccess = vi.fn()

    await client.post('/users', { name: 'Ana' }, { validate: ['name'], onPrecognitionSuccess: async () => undefined, onSuccess })

    expect(onSuccess).toHaveBeenCalledWith(undefined)
  })

  it('hands onSuccess nothing too when the first check comes back without rules', async () => {
    const onSuccess = vi.fn()

    await client.post('/plain', { name: 'Ana' }, { validate: ['name'], onPrecognitionSuccess: async () => undefined, onSuccess })

    expect(onSuccess).toHaveBeenCalledWith(undefined)
  })

  it('cancels a check the browser answers itself when a newer request for the form comes in the same tick, as laravel-precognition does', async () => {
    await client.post('/users', { name: 'Ana' }, { validate: ['name'] })
    const calls: string[] = []
    const check = (name: string, label: string) =>
      client.post('/users', { name }, {
        validate: ['name'],
        onSuccess: () => void calls.push(`${label} passed`),
        onValidationError: () => void calls.push(`${label} failed`),
        onFinish: () => void calls.push(`${label} finished`),
      })
    const [older, newer] = await Promise.allSettled([check('Ana', 'older'), check('', 'newer')])

    expect(older).toMatchObject({ status: 'rejected', reason: expect.any(HttpCancelledError) })
    expect(newer.status).toBe('fulfilled')
    expect(calls).toEqual(['older finished', 'newer failed', 'newer finished'])
    expect(server.requests).toHaveLength(1)
  })

  it.each([
    ['learning the rules', false],
    ['with the rules', true],
  ])('only cancels checks with the same fingerprint, as laravel-precognition does, %s', async (_, known) => {
    client.useHttpClient({
      request: async (config) => {
        await new Promise((resolve) => setTimeout(resolve, 1))
        if (config.signal?.aborted) throw new HttpCancelledError()
        const headers = { precognition: 'true', 'precognition-success': 'true', 'precognition-rules': '2' }
        return config.headers?.['Precognition-Rules'] === '2' ? { status: 200, data: { rules: schema }, headers } : { status: 204, data: '', headers }
      },
    })
    const both = async (url: string, first?: string | null, second?: string | null) => {
      if (known) await client.post(url, { email: '' }, { validate: ['name'] })
      const check = (email: string, fingerprint?: string | null) =>
        client.post(url, { email }, { validate: ['email'], fingerprint }).then(
          () => 'passed',
          (error) => (error instanceof HttpCancelledError ? 'cancelled' : error),
        )
      return Promise.all([check('a@example.com', first), check('b@example.com', second)])
    }

    expect(await both('/a', 'row 1', 'row 2')).toEqual(['passed', 'passed'])
    expect(await both('/b', null, null)).toEqual(['passed', 'passed'])
    expect(await both('/c', 'row 1', 'row 1')).toEqual(['cancelled', 'passed'])
    expect(await both('/d')).toEqual(['cancelled', 'passed'])
  })

  it('leaves a check with a signal of its own to the app to cancel, as laravel-precognition does', async () => {
    const signals: Array<AbortSignal | undefined> = []
    client.useHttpClient({
      request: async (config) => {
        signals.push(config.signal)
        const headers = { precognition: 'true', 'precognition-success': 'true', 'precognition-rules': '2' }
        const rules = { bio: field([], { server: true }), title: field([['required']]) }
        return config.headers?.['Precognition-Rules'] === '2' ? { status: 200, data: { rules }, headers } : { status: 204, data: '', headers }
      },
    })
    const { signal } = new AbortController()
    const data = { bio: 'a', title: 'b' }
    await client.post('/bio', data, { validate: ['title'] })
    const settled = await Promise.allSettled([
      client.post('/bio', data, { validate: ['bio'], signal }),
      client.post('/bio', data, { validate: ['title'], signal }),
      client.post('/bio', data, { validate: ['title'] }),
    ])

    expect(signals[1]).toBe(signal)
    expect(signal.aborted).toBe(false)
    expect(settled.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled'])
  })

  it("gives a 422 the browser answers itself its first error as the message, as Laravel's has", async () => {
    await client.post('/users', { name: 'Ana' }, { validate: ['name'] })
    const shown: unknown[] = []
    await client.post('/users', { name: '', age: '9' }, { validate: ['name', 'age'], onValidationError: (response) => void shown.push(response.data) })

    expect(shown).toEqual([{ message: 'required failed', errors: { name: ['required failed'], age: ['min failed'] } }])
  })

  it("doesn't remember the other fields of a 422 that came before their rules ran, like from failedAuthorization()", async () => {
    const rules = { code: field([], { server: true }), username: field([], { server: true }) }
    const sent: string[] = []
    client.useHttpClient({
      request: async (config) => {
        const asked = config.headers?.['Precognition-Rules'] === '2'
        const only = String(config.headers?.['Precognition-Validate-Only'])
        sent.push(only)
        const data = config.data as { code: string; username: string }
        const headers = { precognition: 'true', ...(asked ? { 'precognition-rules': '2' } : {}) }
        // authorize() turns away an expired code, and failedAuthorization() throws for it before any rule runs.
        const taken = only.split(',').includes('username') && data.username === 'taken'
        const errors = data.code === 'expired' ? { code: ['Expired.'] } : taken ? { username: ['Taken.'] } : null
        if (errors) throw new HttpResponseError({ status: 422, data: { errors, ...(asked ? { rules } : {}) }, headers })
        const success = { ...headers, 'precognition-success': 'true' }
        return asked ? { status: 200, data: { rules }, headers: success } : { status: 204, data: '', headers: success }
      },
    })
    const shown: unknown[] = []
    const check = (code: string, validate: string[]) =>
      client
        .post('/join', { code, username: 'taken' }, { validate, onValidationError: (response) => void shown.push(response.data.errors), onPrecognitionSuccess: () => void shown.push({}) })
        .catch(() => null)
    await check('open', ['code'])
    await check('expired', ['code', 'username'])
    await check('open', ['code', 'username'])

    // A 422 drops the pass code had before, so both go again.
    expect(sent).toEqual(['code', 'code,username', 'code,username'])
    expect(shown.at(-1)).toEqual({ username: ['Taken.'] })
  })

  it("runs the app's success callbacks once when its determineSuccessUsing() takes the first check's 200", async () => {
    client.determineSuccessUsing((response) => response.headers?.['precognition-success'] === 'true')
    const calls: string[] = []
    await client.post('/users', blank(), {
      validate: ['name'],
      onPrecognitionSuccess: (response) => void calls.push(`precognition ${response.status}`),
      onSuccess: (response) => void calls.push(`success ${response.status}`),
    })
    client.determineSuccessUsing((response) => response.status === 204 && response.headers?.['precognition-success'] === 'true')

    expect(calls).toEqual(['precognition 204', 'success 204'])
  })

  it("doesn't remember answers while the data holds half an emoji, since PHP then drops the whole body", async () => {
    server = fakeServer({ 'post /bio': { bio: field([], { server: true }) } })
    const check = (bio: string, title: string) => client.post('/bio', { bio, title }, { validate: ['bio'] }).catch(() => null)
    await check('a', 'Hi')
    await check('ab', '😀'.slice(0, 1))
    await check('ab', 'Hi')

    expect(server.requests).toEqual([
      { method: 'post', url: '/bio', only: 'bio', rules: true },
      { method: 'post', url: '/bio', only: 'bio' },
      { method: 'post', url: '/bio', only: 'bio' },
    ])
  })

  it('fetches the rules again for a form after a visit back to its page', async () => {
    navigate('/users/create')
    const form = precognitive()
    await learnRules(form)

    navigate('/users/create')
    form.name = 'Taylor'
    form.validate('name')
    await vi.waitFor(() => expect(server.requests).toEqual([{ method: 'post', url: '/users', only: 'name,age', rules: true }]))
  })

  // Like a tenant's id, which can pick what a Rule::in() list holds.
  it('keeps the rules and answers of requests with other headers apart', async () => {
    const check = (headers: Record<string, string>) => client.post('/users', { name: 'Taylor' }, { validate: ['name'], headers })
    await check({ 'X-Tenant': 'a' })
    await check({ 'x-tenant': 'a' })
    await check({ 'X-Tenant': 'b' })
    await check({ 'X-Tenant': 'a' })

    expect(server.requests).toHaveLength(2)
  })

  it('caches rules for at most 50 URLs', async () => {
    server = fakeServer(Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`post /u${i}`, { bio: field([], { server: true }) }])))
    for (let i = 0; i <= 50; i++) await client.post(`/u${i}`, { bio: 'a' }, { validate: ['bio'] }).catch(() => null)
    server.requests.length = 0
    await client.post('/u1', { bio: 'a' }, { validate: ['bio'] }).catch(() => null)

    expect(server.requests).toEqual([{ method: 'post', url: '/u1', only: 'bio', rules: true }])
  })

  it('can be uninstalled', async () => {
    uninstall()
    const form = precognitive()
    form.name = 'Way too long name'
    form.validate('name')
    await vi.waitFor(() => expect(server.requests).toEqual([{ method: 'post', url: '/users', only: 'name' }]))
  })
})

describe('requests left to plain Precognition', () => {
  const profile = { name: field([['max', ['3']]]), avatar: field([], { server: true, type: 'file' }) }

  it('leaves GET forms alone', async () => {
    server = fakeServer({ 'get /search': { q: field([['max', ['3']]]) } })
    const form = useForm('get', '/search', { q: '' }).setValidationTimeout(1)
    form.q = 'longer'
    form.validate('q')
    await vi.waitFor(() => expect(server.requests).toHaveLength(1))

    expect(server.requests[0]).toMatchObject({ method: 'get', only: 'q' })
    expect(server.requests[0].rules).toBeUndefined()
    expect(form.errors).toEqual({})
  })

  it('leaves DELETE requests alone too', async () => {
    server = fakeServer({ 'delete /users/1': { reason: field([['max', ['3']]]) } })
    await client.delete('/users/1', { reason: 'longer' }, { validate: ['reason'] }).catch(() => null)

    expect(server.requests).toHaveLength(1)
    expect(server.requests[0].rules).toBeUndefined()
  })

  it('clears the cache after a DELETE submit too', async () => {
    server = fakeServer({ 'post /bio': { bio: field([], { server: true }) } })
    const check = () => client.post('/bio', { bio: 'ab' }, { validate: ['bio'] }).catch(() => null)
    await check()
    await client.delete('/bio/1', {}, { precognitive: false }).catch(() => null)
    await check()

    expect(server.requests).toEqual([
      { method: 'post', url: '/bio', only: 'bio', rules: true },
      { method: 'delete', url: '/bio/1', only: undefined },
      { method: 'post', url: '/bio', only: 'bio', rules: true },
    ])
  })

  it('leaves requests with a file alone', async () => {
    server = fakeServer({ 'post /profile': profile })
    const form = useForm('post', '/profile', { name: '', avatar: null as File | null }).setValidationTimeout(1).validateFiles()
    form.name = 'ab'
    form.validate('name')
    await vi.waitFor(() => expect(server.requests).toHaveLength(1))

    form.avatar = new File(['PNG'], 'me.png')
    form.name = 'longer'
    form.validate('name')
    await vi.waitFor(() => expect(server.requests).toHaveLength(2))

    expect(server.requests[1]).toEqual({ method: 'post', url: '/profile', only: 'name' })
  })

  it('leaves requests with params alone', async () => {
    await client.post('/users', { name: 'Way too long name' }, { validate: ['name'], params: { team: 'red' } }).catch(() => null)

    expect(server.requests).toEqual([{ method: 'post', url: '/users', only: 'name' }])
  })

  it('leaves requests with data or a URL in their config alone', async () => {
    await client.post('/users', { name: 'ok' }, { validate: ['name'], data: { name: 'Way too long name' } }).catch(() => null)
    await client.post('/users', { name: 'ok' }, { validate: ['name'], url: '/elsewhere' }).catch(() => null)

    expect(server.requests).toEqual([
      { method: 'post', url: '/users', only: 'name' },
      { method: 'post', url: '/elsewhere', only: 'name' },
    ])
  })

  it('leaves requests with their own Content-Type alone', async () => {
    const config = { validate: ['name'], headers: { 'content-type': 'multipart/form-data' } }
    await client.post('/users', { name: 'Way too long name' }, config).catch(() => null)

    expect(server.requests).toEqual([{ method: 'post', url: '/users', only: 'name' }])
  })

  it('leaves requests alone whose X-HTTP-Method-Override picks the method Laravel routes them by', async () => {
    const config = { validate: ['name'], headers: { 'X-HTTP-Method-Override': 'PUT' } }
    await client.post('/users', { name: 'Way too long name' }, config).catch(() => null)

    expect(server.requests).toEqual([{ method: 'post', url: '/users', only: 'name' }])
  })

  it('leaves FormData alone', async () => {
    const data = new FormData()
    data.append('name', 'Taylor')
    await client.post('/users', data as never, { validate: ['name'] }).catch(() => null)

    expect(server.requests).toEqual([{ method: 'post', url: '/users', only: 'name' }])
  })
})

describe('other entry points', () => {
  it('covers useForm(data).withPrecognition(method, url)', async () => {
    const form = useForm(blank()).withPrecognition('post', '/users').setValidationTimeout(1)
    form.name = 'Taylor'
    form.validate('name')
    await vi.waitFor(() => expect(server.requests).toHaveLength(1))

    form.name = 'Way too long name'
    form.validate('name')
    await vi.waitFor(() => expect(form.errors).toEqual({ name: 'max failed' }))

    expect(server.requests).toHaveLength(1)
  })

  it('covers the <Form> component', async () => {
    const slot: { validate?: (field: string) => void; errors?: Record<string, string> } = {}
    const root = document.createElement('div')
    document.body.append(root)

    createApp({
      render: () =>
        h(Form, { action: '/users', method: 'post', validationTimeout: 1 }, {
          default: (props: typeof slot) => {
            Object.assign(slot, props)
            return [h('input', { name: 'name' }), h('p', props.errors!.name)]
          },
        }),
    }).mount(root)
    await nextTick()

    const input = root.querySelector('input')!
    input.value = 'Taylor'
    slot.validate!('name')
    await vi.waitFor(() => expect(server.requests).toHaveLength(1))

    input.value = 'Way too long name'
    slot.validate!('name')
    await vi.waitFor(() => expect(slot.errors).toEqual({ name: 'max failed' }))

    expect(server.requests).toHaveLength(1)
  })
})

describe("the app's own rules", () => {
  // The browser half of an app's own iso_date rule.
  const iso_date: RuleValidator = (value) => {
    const date = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null
    if (!date) return false
    const [year, month, day] = date.slice(1).map(Number)
    const parsed = new Date(0)
    parsed.setUTCFullYear(year, month - 1, day)
    return year >= 1 && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
  }

  beforeEach(() => {
    uninstall()
    server = fakeServer({ 'post /people': { birthday: field([['required'], ['iso_date']]) } })
    uninstall = setupPrecognitionPlus({ rules: { iso_date } })
  })

  it('checks a rule from setupPrecognitionPlus({ rules }) in the browser, with the message the server sent', async () => {
    const form = useForm('post', '/people', { birthday: '' }).setValidationTimeout(1)
    form.birthday = '2024-02-29'
    form.validate('birthday')
    await vi.waitFor(() => expect(form.valid('birthday')).toBe(true))

    form.birthday = '2024-02-30'
    form.validate('birthday')
    await vi.waitFor(() => expect(form.errors).toEqual({ birthday: 'iso_date failed' }))

    form.birthday = '2028-02-29'
    form.validate('birthday')
    await vi.waitFor(() => expect(form.valid('birthday')).toBe(true))

    expect(server.requests).toEqual([{ method: 'post', url: '/people', only: 'birthday', rules: true }])
  })
})
