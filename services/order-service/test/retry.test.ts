// Unit tests for withRetry. We inject `sleep` and `random` so tests are instant and
// deterministic — no real timers, no flaky waits.
import { withRetry } from '../src/clients/retry'

const noSleep = jest.fn(async () => {})
const noJitter = () => 0 // sleeps would be 0ms anyway, but documents intent

describe('withRetry', () => {
  it('returns the value on the first attempt when fn succeeds', async () => {
    const fn = jest.fn().mockResolvedValueOnce('ok')
    const result = await withRetry(fn, {
      maxAttempts: 3,
      baseMs: 100,
      shouldRetry: () => true,
      sleep: noSleep,
      random: noJitter,
    })
    expect(result).toBe('ok')
    expect(fn).toHaveBeenCalledTimes(1)
    expect(noSleep).not.toHaveBeenCalled()
  })

  it('retries until success and returns the eventual value', async () => {
    const fn = jest
      .fn()
      .mockRejectedValueOnce(new Error('blip 1'))
      .mockRejectedValueOnce(new Error('blip 2'))
      .mockResolvedValueOnce('finally ok')
    const result = await withRetry(fn, {
      maxAttempts: 3,
      baseMs: 100,
      shouldRetry: () => true,
      sleep: noSleep,
      random: noJitter,
    })
    expect(result).toBe('finally ok')
    expect(fn).toHaveBeenCalledTimes(3)
    expect(noSleep).toHaveBeenCalledTimes(2) // slept between 1→2 and 2→3, NOT after the success
  })

  it('throws the last error after exhausting maxAttempts', async () => {
    const fn = jest.fn().mockRejectedValue(new Error('always broken'))
    await expect(
      withRetry(fn, {
        maxAttempts: 3,
        baseMs: 100,
        shouldRetry: () => true,
        sleep: noSleep,
        random: noJitter,
      }),
    ).rejects.toThrow('always broken')
    expect(fn).toHaveBeenCalledTimes(3)
    expect(noSleep).toHaveBeenCalledTimes(2) // no sleep after the FINAL failure
  })

  it('does not retry when shouldRetry returns false (non-retryable error)', async () => {
    const fn = jest.fn().mockRejectedValue(new Error('400 bad request'))
    await expect(
      withRetry(fn, {
        maxAttempts: 5,
        baseMs: 100,
        shouldRetry: () => false,
        sleep: noSleep,
        random: noJitter,
      }),
    ).rejects.toThrow('400 bad request')
    expect(fn).toHaveBeenCalledTimes(1)
    expect(noSleep).not.toHaveBeenCalled()
  })

  it('uses exponential-with-jitter backoff windows: random * baseMs * 2^attempt', async () => {
    const fn = jest.fn().mockRejectedValue(new Error('boom'))
    const sleepCalls: number[] = []
    const sleepSpy = async (ms: number) => {
      sleepCalls.push(ms)
    }
    // random returns 0.5 → sleep = floor(0.5 * window)
    await expect(
      withRetry(fn, {
        maxAttempts: 4,
        baseMs: 100,
        shouldRetry: () => true,
        sleep: sleepSpy,
        random: () => 0.5,
      }),
    ).rejects.toThrow('boom')
    // 4 attempts → 3 sleeps; windows are base*1, base*2, base*4 → 50, 100, 200
    expect(sleepCalls).toEqual([50, 100, 200])
  })
})
