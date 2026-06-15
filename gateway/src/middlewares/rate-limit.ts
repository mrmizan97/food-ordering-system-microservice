// Sliding-window rate limiting at the edge — keeps brute-force attempts and run-away clients
// off the downstream services. In-memory store: one gateway process, no Redis required for v1.
// Replace with a Redis-backed `INCR` + `EXPIRE` when the gateway scales horizontally.
//
// Two pools, both configurable via env:
//   AUTH_LIMIT     — strict, by IP, covers /auth/* (brute-force login defence)
//   GENERAL_LIMIT  — looser, by x-user-id (after the auth middleware sets req.user)
//                    falls back to IP when there's no user (e.g. health check from a tool)
import type { Request, Response, NextFunction } from 'express'

interface Bucket {
  count: number
  resetAt: number
}

function makeStore() {
  const buckets = new Map<string, Bucket>()
  return {
    hit(key: string, limit: number, windowMs: number): { allowed: boolean; remaining: number; resetAt: number } {
      const now = Date.now()
      const bucket = buckets.get(key)
      if (!bucket || bucket.resetAt <= now) {
        const fresh = { count: 1, resetAt: now + windowMs }
        buckets.set(key, fresh)
        return { allowed: true, remaining: limit - 1, resetAt: fresh.resetAt }
      }
      bucket.count += 1
      return { allowed: bucket.count <= limit, remaining: Math.max(0, limit - bucket.count), resetAt: bucket.resetAt }
    },
    // periodic prune so the map doesn't grow forever in a long-running process
    prune() {
      const now = Date.now()
      for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k)
    },
  }
}

export interface RateLimitOptions {
  authLimit?: number
  authWindowMs?: number
  generalLimit?: number
  generalWindowMs?: number
}

export function makeRateLimit(opts: RateLimitOptions = {}) {
  const authLimit = opts.authLimit ?? Number(process.env.AUTH_LIMIT ?? 5)
  const authWindowMs = opts.authWindowMs ?? Number(process.env.AUTH_WINDOW_MS ?? 60_000)
  const generalLimit = opts.generalLimit ?? Number(process.env.GENERAL_LIMIT ?? 120)
  const generalWindowMs = opts.generalWindowMs ?? Number(process.env.GENERAL_WINDOW_MS ?? 60_000)

  const authStore = makeStore()
  const generalStore = makeStore()
  // prune every minute so the maps don't leak in long-lived processes
  const pruneTimer = setInterval(() => { authStore.prune(); generalStore.prune() }, 60_000)
  pruneTimer.unref?.()

  return function rateLimit(req: Request, res: Response, next: NextFunction) {
    const ip = req.ip || req.socket.remoteAddress || 'unknown'
    const isAuth = req.url.startsWith('/auth/')
    const key = isAuth
      ? `auth:${ip}`
      : `gen:${req.user?.id ?? ip}`
    const limit = isAuth ? authLimit : generalLimit
    const windowMs = isAuth ? authWindowMs : generalWindowMs

    const result = (isAuth ? authStore : generalStore).hit(key, limit, windowMs)
    res.setHeader('x-ratelimit-limit', String(limit))
    res.setHeader('x-ratelimit-remaining', String(result.remaining))
    res.setHeader('x-ratelimit-reset', String(Math.ceil(result.resetAt / 1000)))

    if (!result.allowed) {
      const retryAfter = Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000))
      res.setHeader('retry-after', String(retryAfter))
      return res.status(429).json({ error: 'too many requests' })
    }
    next()
  }
}
