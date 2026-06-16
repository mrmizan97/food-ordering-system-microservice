// Minimal upstream client — plain fetch + timeout. The order-service shows the
// production-grade retry/breaker pattern; we keep delivery-service light because
// the only paths that talk to upstreams are non-customer-facing (event handlers)
// and a single 503 just delays the assignment, doesn't break anything.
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
}

export async function httpGetJson<T>(url: string, opts: GetOptions): Promise<T | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), env.HTTP_CLIENT_TIMEOUT_MS)
  const headers: Record<string, string> = { accept: 'application/json' }
  if (opts.requestId) headers['x-request-id'] = opts.requestId
  try {
    const res = await fetch(url, { method: 'GET', headers, signal: controller.signal })
    if (res.status === 404) return null
    if (!res.ok) {
      throw new UpstreamError(opts.service, 'status', res.status, `${opts.service} returned ${res.status}`)
    }
    return (await res.json()) as T | null
  } catch (err) {
    if (err instanceof UpstreamError) throw err
    const aborted = (err as { name?: string }).name === 'AbortError'
    throw new UpstreamError(
      opts.service,
      aborted ? 'timeout' : 'network',
      null,
      aborted ? `${opts.service} timed out` : `${opts.service} unreachable`,
    )
  } finally {
    clearTimeout(timer)
  }
}
