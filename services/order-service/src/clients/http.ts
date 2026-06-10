// Phase 2 — composed upstream client: breaker → retry → timeout+fetch.
//
// Order matters:
//   - breaker is the OUTER layer. If the breaker is OPEN we fail fast without retrying —
//     no point burning 600ms of backoff to call something we know is dead.
//   - retry is the MIDDLE layer. It retries transient failures (timeout/network),
//     but never status errors (4xx/5xx) — those won't change on retry.
//   - timeout+fetch is the INNER layer. Each individual attempt is bounded.
//
// The breaker only counts transport-layer failures. A 400 from user-service is not a
// sign that user-service is dying — it means we sent bad input. Counting those would
// trip the breaker for client bugs, which is silly.
import { env } from '../config/env'
import { withRetry } from './retry'
import { CircuitBreaker, CircuitOpenError } from './circuit-breaker'

export class UpstreamError extends Error {
  constructor(
    public readonly service: string,
    public readonly kind: 'timeout' | 'network' | 'status' | 'breaker_open',
    public readonly status: number | null,
    message: string,
  ) {
    super(message)
  }
}

interface GetOptions {
  service: string
  requestId?: string
  timeoutMs?: number
}

// the single shared breaker for all upstream calls from this process.
// per-host state lives inside it (keyed by `service`).
const breaker = new CircuitBreaker({
  threshold: env.HTTP_BREAKER_THRESHOLD,
  cooldownMs: env.HTTP_BREAKER_COOLDOWN_MS,
})

/** test helper — reset breaker state between tests */
export const __resetBreakerForTests = () => breaker.reset()

/** test helper — inspect breaker state */
export const __inspectBreakerForTests = (host: string) => breaker.inspect(host)

// a "transient" failure is one where retrying might help: the request never reached the
// server (network), or it reached but didn't answer in time (timeout). HTTP status
// errors are deterministic — retrying a 400 just produces another 400.
const isTransient = (err: unknown): boolean =>
  err instanceof UpstreamError && (err.kind === 'timeout' || err.kind === 'network')

async function fetchWithTimeout(url: string, opts: GetOptions): Promise<Response> {
  const timeoutMs = opts.timeoutMs ?? env.HTTP_CLIENT_TIMEOUT_MS
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  const headers: Record<string, string> = { accept: 'application/json' }
  if (opts.requestId) headers['x-request-id'] = opts.requestId

  try {
    return await fetch(url, { method: 'GET', headers, signal: controller.signal })
  } catch (err) {
    const aborted = (err as { name?: string }).name === 'AbortError'
    throw new UpstreamError(
      opts.service,
      aborted ? 'timeout' : 'network',
      null,
      aborted ? `${opts.service} timed out after ${timeoutMs}ms` : `${opts.service} unreachable`,
    )
  } finally {
    clearTimeout(timer)
  }
}

export async function httpGetJson<T>(url: string, opts: GetOptions): Promise<T | null> {
  try {
    return await breaker.exec(
      opts.service,
      () =>
        withRetry(
          async () => {
            const res = await fetchWithTimeout(url, opts)
            if (res.status === 404) return null
            if (!res.ok) {
              throw new UpstreamError(
                opts.service,
                'status',
                res.status,
                `${opts.service} returned ${res.status}`,
              )
            }
            return (await res.json()) as T | null
          },
          {
            maxAttempts: env.HTTP_RETRY_MAX_ATTEMPTS,
            baseMs: env.HTTP_RETRY_BASE_MS,
            shouldRetry: isTransient,
          },
        ),
      isTransient,
    )
  } catch (err) {
    if (err instanceof CircuitOpenError) {
      // translate breaker's internal error into our public UpstreamError vocabulary
      throw new UpstreamError(opts.service, 'breaker_open', null, err.message)
    }
    throw err
  }
}
