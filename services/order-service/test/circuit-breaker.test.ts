// Unit tests for the hand-built circuit breaker. We inject a fake `now()` clock so
// "30 seconds passed" is a single variable bump, not a real wait.
import { CircuitBreaker, CircuitOpenError } from '../src/clients/circuit-breaker'

// every error is a "real" transport-style failure that should count toward opening
const everythingCounts = () => true

// a fixed-clock helper: bump time forward by jumping `t` between calls
const makeClock = () => {
  let t = 1_000_000 // arbitrary start
  return { now: () => t, advance: (ms: number) => (t += ms) }
}

const transientFail = () => Promise.reject(new Error('network blip'))
const ok = () => Promise.resolve('ok')

describe('CircuitBreaker', () => {
  it('starts CLOSED for a new host', () => {
    const cb = new CircuitBreaker({ threshold: 3, cooldownMs: 1000 })
    expect(cb.inspect('user-service').state).toBe('CLOSED')
  })

  it('successes while CLOSED reset the failure counter', async () => {
    const cb = new CircuitBreaker({ threshold: 3, cooldownMs: 1000 })
    await cb.exec('user-service', transientFail, everythingCounts).catch(() => {})
    await cb.exec('user-service', transientFail, everythingCounts).catch(() => {})
    expect(cb.inspect('user-service').consecutiveFailures).toBe(2)
    await cb.exec('user-service', ok, everythingCounts)
    expect(cb.inspect('user-service').consecutiveFailures).toBe(0)
    expect(cb.inspect('user-service').state).toBe('CLOSED')
  })

  it('opens after `threshold` consecutive counted failures', async () => {
    const cb = new CircuitBreaker({ threshold: 3, cooldownMs: 1000 })
    for (let i = 0; i < 3; i++) {
      await cb.exec('user-service', transientFail, everythingCounts).catch(() => {})
    }
    expect(cb.inspect('user-service').state).toBe('OPEN')
  })

  it('fails fast with CircuitOpenError while OPEN — fn is not called', async () => {
    const cb = new CircuitBreaker({ threshold: 1, cooldownMs: 1000 })
    await cb.exec('user-service', transientFail, everythingCounts).catch(() => {})
    expect(cb.inspect('user-service').state).toBe('OPEN')

    const fn = jest.fn(ok)
    await expect(cb.exec('user-service', fn, everythingCounts)).rejects.toBeInstanceOf(CircuitOpenError)
    expect(fn).not.toHaveBeenCalled()
  })

  it('transitions OPEN → HALF_OPEN after the cooldown elapses', async () => {
    const clock = makeClock()
    const cb = new CircuitBreaker({ threshold: 1, cooldownMs: 1000, now: clock.now })
    await cb.exec('user-service', transientFail, everythingCounts).catch(() => {})
    expect(cb.inspect('user-service').state).toBe('OPEN')

    clock.advance(1001) // past the cooldown
    const fn = jest.fn(ok)
    await cb.exec('user-service', fn, everythingCounts)
    // the call went through (HALF_OPEN probe) and succeeded → CLOSED
    expect(fn).toHaveBeenCalledTimes(1)
    expect(cb.inspect('user-service').state).toBe('CLOSED')
  })

  it('HALF_OPEN probe that fails goes straight back to OPEN with fresh cooldown', async () => {
    const clock = makeClock()
    const cb = new CircuitBreaker({ threshold: 1, cooldownMs: 1000, now: clock.now })
    await cb.exec('user-service', transientFail, everythingCounts).catch(() => {})
    clock.advance(1001) // past cooldown → next call will be HALF_OPEN
    await cb.exec('user-service', transientFail, everythingCounts).catch(() => {})
    expect(cb.inspect('user-service').state).toBe('OPEN')

    // a tiny advance is NOT enough — the cooldown was reset by the failed probe
    clock.advance(500)
    const fn = jest.fn(ok)
    await expect(cb.exec('user-service', fn, everythingCounts)).rejects.toBeInstanceOf(CircuitOpenError)
    expect(fn).not.toHaveBeenCalled()
  })

  it('non-counted errors propagate but do NOT count toward opening', async () => {
    const cb = new CircuitBreaker({ threshold: 3, cooldownMs: 1000 })
    const isStatusError = (e: unknown) => (e as Error).message.startsWith('transport-')
    // 5 calls fail with a 4xx-style error that should be ignored by the breaker
    for (let i = 0; i < 5; i++) {
      await cb
        .exec('user-service', () => Promise.reject(new Error('400 bad request')), isStatusError)
        .catch(() => {})
    }
    expect(cb.inspect('user-service').state).toBe('CLOSED')
    expect(cb.inspect('user-service').consecutiveFailures).toBe(0)
  })

  it('per-host isolation — user-service open does not affect restaurant-service', async () => {
    const cb = new CircuitBreaker({ threshold: 1, cooldownMs: 1000 })
    await cb.exec('user-service', transientFail, everythingCounts).catch(() => {})
    expect(cb.inspect('user-service').state).toBe('OPEN')
    expect(cb.inspect('restaurant-service').state).toBe('CLOSED')

    // restaurant-service is unaffected and still flows
    const res = await cb.exec('restaurant-service', ok, everythingCounts)
    expect(res).toBe('ok')
  })
})
