// Phase 2 — hand-built circuit breaker.
//
// Why: retries help with *brief* blips. But if a downstream service is genuinely down
// (crashed, restarting, partitioned), retrying just wastes time and floods the dying
// service with requests. The breaker says: "I've seen 5 failures in a row from
// user-service — I'll stop calling it for 30 seconds and let it breathe."
//
// Three states:
//   CLOSED      → normal. count consecutive failures. at threshold → flip to OPEN.
//   OPEN        → fail fast. don't call the upstream at all. after cooldown → HALF_OPEN.
//   HALF_OPEN   → let ONE probe call through. success → CLOSED. failure → OPEN again.
//
// Scoped per-host: if user-service is unhealthy, restaurant-service calls still work.
// "Host" here is the service key we pass in (e.g. "user-service") — one breaker per key.

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN'

export class CircuitOpenError extends Error {
  constructor(public readonly host: string) {
    super(`circuit breaker is open for ${host}`)
  }
}

export interface CircuitBreakerOptions {
  /** consecutive failures while CLOSED before the breaker trips OPEN */
  threshold: number
  /** how long to stay OPEN before allowing a single HALF_OPEN probe (ms) */
  cooldownMs: number
  /** injectable clock for tests; defaults to Date.now */
  now?: () => number
}

interface HostState {
  state: CircuitState
  consecutiveFailures: number
  openedAt: number // ms — only meaningful while OPEN
}

export class CircuitBreaker {
  private readonly hosts = new Map<string, HostState>()
  private readonly now: () => number

  constructor(private readonly opts: CircuitBreakerOptions) {
    this.now = opts.now ?? Date.now
  }

  /**
   * Run `fn` under the breaker for `host`. Three things can happen:
   *   1. breaker OPEN + still in cooldown → throw CircuitOpenError, fn never runs
   *   2. fn runs and succeeds              → record success (close if half-open)
   *   3. fn runs and throws                → record failure (open if threshold hit)
   *
   * Only failures considered "real" (transport-layer) should be reported via
   * `isCountedFailure`. A 4xx status, for example, is not a sign the upstream is
   * unhealthy — it means we sent it bad input. Don't open the breaker over that.
   */
  async exec<T>(host: string, fn: () => Promise<T>, isCountedFailure: (err: unknown) => boolean): Promise<T> {
    const s = this.getState(host)

    // OPEN: fail fast unless the cooldown has elapsed (then promote to HALF_OPEN)
    if (s.state === 'OPEN') {
      if (this.now() - s.openedAt < this.opts.cooldownMs) {
        throw new CircuitOpenError(host)
      }
      s.state = 'HALF_OPEN'
    }

    try {
      const result = await fn()
      // success while HALF_OPEN means the dependency recovered — close fully.
      // success while CLOSED just resets the failure streak.
      s.state = 'CLOSED'
      s.consecutiveFailures = 0
      return result
    } catch (err) {
      if (!isCountedFailure(err)) {
        // a 4xx (or anything else we don't count) doesn't affect breaker health.
        // we still propagate the error to the caller though.
        throw err
      }
      // a HALF_OPEN probe that fails goes straight back to OPEN with a fresh cooldown.
      if (s.state === 'HALF_OPEN') {
        s.state = 'OPEN'
        s.openedAt = this.now()
        s.consecutiveFailures = this.opts.threshold // already tripped
        throw err
      }
      // CLOSED → count the failure; trip OPEN if we hit the threshold.
      s.consecutiveFailures += 1
      if (s.consecutiveFailures >= this.opts.threshold) {
        s.state = 'OPEN'
        s.openedAt = this.now()
      }
      throw err
    }
  }

  /** test/inspection helper — what state is the breaker for this host in? */
  inspect(host: string): Readonly<HostState> {
    return { ...this.getState(host) }
  }

  /** test helper — clear all per-host state */
  reset(): void {
    this.hosts.clear()
  }

  private getState(host: string): HostState {
    let s = this.hosts.get(host)
    if (!s) {
      s = { state: 'CLOSED', consecutiveFailures: 0, openedAt: 0 }
      this.hosts.set(host, s)
    }
    return s
  }
}
