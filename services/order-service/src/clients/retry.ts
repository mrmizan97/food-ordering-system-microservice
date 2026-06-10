// Phase 2 — generic retry-with-backoff helper.
//
// Idea: when an upstream call fails for a *transient* reason (a 200ms blip, a brief
// network hiccup), retrying after a short pause usually succeeds. We don't retry forever
// (that just amplifies a real outage), and we don't retry *every* error (a 4xx will
// keep being a 4xx — retrying is pointless).
//
// Backoff = wait longer between each attempt so we don't hammer a struggling service.
//   attempt 0: wait random(0, base * 1)   = 0–100ms
//   attempt 1: wait random(0, base * 2)   = 0–200ms
//   attempt 2: wait random(0, base * 4)   = 0–400ms
//
// "Full jitter" (random across the window, not a fixed exponential) prevents a thundering
// herd: if 100 orders all retry at the exact same instant, the downstream sees one big
// spike instead of a smooth trickle. Jitter spreads them out.

export interface RetryOptions {
  /** total attempts including the first call. e.g. 3 = 1 initial + 2 retries */
  maxAttempts: number
  /** baseline backoff in ms — the exponential window starts here */
  baseMs: number
  /** decide whether a thrown error is retryable. non-matching errors propagate immediately */
  shouldRetry: (err: unknown) => boolean
  /** injectable sleep so tests don't actually wait; defaults to real setTimeout */
  sleep?: (ms: number) => Promise<void>
  /** injectable RNG for deterministic tests; defaults to Math.random */
  random?: () => number
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions): Promise<T> {
  const sleep = opts.sleep ?? realSleep
  const random = opts.random ?? Math.random
  let lastErr: unknown

  for (let attempt = 0; attempt < opts.maxAttempts; attempt++) {
    try {
      return await fn()
    } catch (err) {
      lastErr = err
      // non-retryable → bail out immediately; don't waste backoff on a 4xx
      if (!opts.shouldRetry(err)) throw err
      // last attempt failed → no point sleeping, just throw
      if (attempt === opts.maxAttempts - 1) throw err
      // full-jitter backoff: random window grows exponentially
      const window = opts.baseMs * 2 ** attempt
      await sleep(Math.floor(random() * window))
    }
  }

  // unreachable in practice (the loop either returns or throws), but satisfies TS
  throw lastErr
}
