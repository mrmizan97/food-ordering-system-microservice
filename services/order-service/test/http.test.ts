// Phase 2 — integration tests for the composed httpGetJson.
//
// Unlike orders.test.ts (which mocks the *client* layer), this file mocks `global.fetch`
// and exercises the REAL retry + circuit-breaker composition. This is where we prove
// the layers wire together correctly.

import {
  httpGetJson,
  UpstreamError,
  __resetBreakerForTests,
  __inspectBreakerForTests,
} from '../src/clients/http'

// shrink the retry backoff to zero in tests so retries are instant.
// (the breaker state itself is process-global, hence the reset before each test.)
jest.mock('../src/config/env', () => ({
  env: {
    HTTP_CLIENT_TIMEOUT_MS: 100,
    HTTP_RETRY_MAX_ATTEMPTS: 3,
    HTTP_RETRY_BASE_MS: 0, // → backoff windows collapse to 0ms
    HTTP_BREAKER_THRESHOLD: 3,
    HTTP_BREAKER_COOLDOWN_MS: 1000,
  },
}))

const URL_USER = 'http://user-service/users/1'
const URL_RESTAURANT = 'http://restaurant-service/restaurants/10'

// quick helper: build a Response-shaped object the fetch wrapper can read
const okResponse = (body: unknown): Response =>
  ({
    ok: true,
    status: 200,
    json: async () => body,
  }) as unknown as Response

const statusResponse = (status: number): Response =>
  ({
    ok: false,
    status,
    json: async () => ({}),
  }) as unknown as Response

beforeEach(() => {
  __resetBreakerForTests() // forget breaker state between tests
  jest.restoreAllMocks()
})

describe('httpGetJson — happy path', () => {
  it('returns parsed body on 200', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValueOnce(okResponse({ id: 1, name: 'Mizan' }))
    const result = await httpGetJson<{ id: number; name: string }>(URL_USER, { service: 'user-service' })
    expect(result).toEqual({ id: 1, name: 'Mizan' })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('returns null on 404 (treated as "not found", not an error)', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValueOnce(statusResponse(404))
    const result = await httpGetJson(URL_USER, { service: 'user-service' })
    expect(result).toBeNull()
  })
})

describe('httpGetJson — retries on transient failures', () => {
  it('succeeds after 2 transient failures then a success (3 total calls)', async () => {
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockRejectedValueOnce(new TypeError('fetch failed'))   // network blip 1
      .mockRejectedValueOnce(new TypeError('fetch failed'))   // network blip 2
      .mockResolvedValueOnce(okResponse({ id: 1 }))           // recovers

    const result = await httpGetJson(URL_USER, { service: 'user-service' })
    expect(result).toEqual({ id: 1 })
    expect(fetchSpy).toHaveBeenCalledTimes(3)
  })

  it('gives up after maxAttempts transient failures and throws UpstreamError', async () => {
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new TypeError('fetch failed'))

    await expect(httpGetJson(URL_USER, { service: 'user-service' })).rejects.toMatchObject({
      service: 'user-service',
      kind: 'network',
    })
    expect(fetchSpy).toHaveBeenCalledTimes(3) // HTTP_RETRY_MAX_ATTEMPTS
  })

  it('does NOT retry on a 4xx status (deterministic, not transient)', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(statusResponse(400))

    await expect(httpGetJson(URL_USER, { service: 'user-service' })).rejects.toMatchObject({
      service: 'user-service',
      kind: 'status',
      status: 400,
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1) // no retry
  })

  it('does NOT retry on a 5xx status either (Phase 2 rule: status errors do not retry)', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(statusResponse(503))

    await expect(httpGetJson(URL_USER, { service: 'user-service' })).rejects.toMatchObject({
      kind: 'status',
      status: 503,
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })
})

describe('httpGetJson — circuit breaker', () => {
  it('opens after THRESHOLD consecutive transient-failure CALLS, then fails fast', async () => {
    // Each call exhausts retries (3 network failures) before the breaker counts ONE failure.
    // Threshold = 3 → we need 3 fully-failing calls to trip OPEN.
    const fetchSpy = jest.spyOn(global, 'fetch').mockRejectedValue(new TypeError('fetch failed'))

    for (let i = 0; i < 3; i++) {
      await httpGetJson(URL_USER, { service: 'user-service' }).catch(() => {})
    }
    expect(__inspectBreakerForTests('user-service').state).toBe('OPEN')

    // 4th call: breaker is OPEN → fail fast, fetch is NOT called at all
    const callsBefore = fetchSpy.mock.calls.length
    await expect(httpGetJson(URL_USER, { service: 'user-service' })).rejects.toMatchObject({
      service: 'user-service',
      kind: 'breaker_open',
    })
    expect(fetchSpy.mock.calls.length).toBe(callsBefore) // no new fetch calls
  })

  it('per-host isolation: user-service breaker open does not affect restaurant-service', async () => {
    jest.spyOn(global, 'fetch').mockImplementation(async (url: unknown) => {
      if (String(url).includes('user-service')) {
        throw new TypeError('fetch failed') // user-service is down
      }
      return okResponse({ id: 10, ownerId: 2, name: 'Burger Hut', isOpen: true }) // restaurant healthy
    })

    // trip user-service breaker
    for (let i = 0; i < 3; i++) {
      await httpGetJson(URL_USER, { service: 'user-service' }).catch(() => {})
    }
    expect(__inspectBreakerForTests('user-service').state).toBe('OPEN')

    // restaurant-service should still work
    const result = await httpGetJson(URL_RESTAURANT, { service: 'restaurant-service' })
    expect(result).toMatchObject({ id: 10, name: 'Burger Hut' })
    expect(__inspectBreakerForTests('restaurant-service').state).toBe('CLOSED')
  })

  it('a 4xx status does NOT count toward opening the breaker (client bug, not provider health)', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(statusResponse(400))

    // 10 calls all returning 400 — breaker stays CLOSED throughout
    for (let i = 0; i < 10; i++) {
      await httpGetJson(URL_USER, { service: 'user-service' }).catch(() => {})
    }
    expect(__inspectBreakerForTests('user-service').state).toBe('CLOSED')
  })
})

describe('httpGetJson — request headers', () => {
  it('forwards x-request-id when provided', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValueOnce(okResponse({ id: 1 }))
    await httpGetJson(URL_USER, { service: 'user-service', requestId: 'trace-abc' })
    const init = fetchSpy.mock.calls[0][1] as RequestInit
    const headers = init.headers as Record<string, string>
    expect(headers['x-request-id']).toBe('trace-abc')
  })

  it('omits x-request-id when not provided', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValueOnce(okResponse({ id: 1 }))
    await httpGetJson(URL_USER, { service: 'user-service' })
    const init = fetchSpy.mock.calls[0][1] as RequestInit
    const headers = init.headers as Record<string, string>
    expect(headers['x-request-id']).toBeUndefined()
  })
})

describe('UpstreamError kinds', () => {
  it('all four kinds are valid', () => {
    const kinds: Array<UpstreamError['kind']> = ['timeout', 'network', 'status', 'breaker_open']
    expect(kinds).toHaveLength(4)
  })
})
