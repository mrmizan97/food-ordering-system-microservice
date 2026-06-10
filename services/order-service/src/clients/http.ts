// minimal fetch wrapper — adds a per-call timeout, forwards the correlation id, and
// turns transport/timeout/non-2xx into a typed UpstreamError so callers can branch on it.
//
// Phase 1 reach: just GET. Phase 2 will layer retries + a hand-built circuit breaker
// on top of this same helper.
import { env } from '../config/env'

export class UpstreamError extends Error {
  constructor(
    public readonly service: string,
    public readonly kind: 'timeout' | 'network' | 'status',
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

export async function httpGetJson<T>(url: string, opts: GetOptions): Promise<T | null> {
  const timeoutMs = opts.timeoutMs ?? env.HTTP_CLIENT_TIMEOUT_MS
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  const headers: Record<string, string> = { accept: 'application/json' }
  if (opts.requestId) headers['x-request-id'] = opts.requestId

  let res: Response
  try {
    res = await fetch(url, { method: 'GET', headers, signal: controller.signal })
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

  if (res.status === 404) return null
  if (!res.ok) {
    throw new UpstreamError(
      opts.service,
      'status',
      res.status,
      `${opts.service} returned ${res.status}`,
    )
  }

  return (await res.json()) as T
}
