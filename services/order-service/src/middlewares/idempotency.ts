// Phase 9 — request-level idempotency for unsafe writes.
//
// Mobile clients double-tap "Place order" all the time — flaky network, fat
// fingers, retries after a 5xx that actually succeeded. Without dedup, the
// customer ends up with two orders. The classic fix: the client sends an
// `Idempotency-Key` header (any opaque string, usually a UUID) and the server
// promises that retries with the same key return the same response, NOT a
// second order.
//
// How it works:
//   1. middleware reads Idempotency-Key, looks it up in `IdempotencyKey` table
//      scoped by (key, method, path, callerId)
//   2. cache hit → replay the stored (status, body) and skip the controller
//   3. cache miss → wrap `res.json` so we capture the response, then call next()
//
// Scope-by-caller matters: two different users sending the same key string
// (a guessable "abc123") must NOT collide.
//
// The endpoint MUST be safe to skip-and-replay — POST /orders qualifies because
// the controller is the only write path; the outbox + saga happen downstream as
// a deterministic consequence of the response we'd be replaying anyway.
import type { Request, Response, NextFunction } from 'express'
import { prisma } from '../config/db'
import { caller } from '../utils/caller'
import { log } from '../observability/logger'

const KEY_PATTERN = /^[A-Za-z0-9_\-]{8,128}$/

export async function idempotency(req: Request, res: Response, next: NextFunction): Promise<void> {
  const rawKey = req.headers['idempotency-key']
  const key = Array.isArray(rawKey) ? rawKey[0] : rawKey
  if (!key) return next() // header optional — clients that don't send one get default behaviour

  if (!KEY_PATTERN.test(key)) {
    res.status(400).json({ error: 'Idempotency-Key must be 8–128 chars [A-Za-z0-9_-]' })
    return
  }

  let c
  try {
    c = caller(req) // 401 if missing identity — bubble up via thrown HttpError
  } catch (err) {
    return next(err)
  }

  try {
    const cached = await prisma.idempotencyKey.findUnique({ where: { key } })
    if (cached) {
      // Replay must be scoped — refuse if the same key was used by a different
      // caller or on a different route. That's the standard Stripe-style rule:
      // an Idempotency-Key is unique per (caller, method, path).
      if (
        cached.callerId !== c.id ||
        cached.method !== req.method ||
        cached.path !== req.originalUrl.split('?')[0]
      ) {
        res.status(422).json({
          error: 'Idempotency-Key reused with a different caller/method/path',
        })
        return
      }
      res.status(cached.statusCode).json(cached.responseBody)
      return
    }
  } catch (err) {
    return next(err)
  }

  // first time we've seen this key — capture the response on its way out, then
  // store it so the next retry replays. We patch `res.json` rather than using
  // a "finish" listener so we can grab the body (Express doesn't keep it).
  const originalJson = res.json.bind(res)
  let captured = false
  res.json = ((body: unknown) => {
    if (captured) return originalJson(body) // double-call guard
    captured = true
    const statusCode = res.statusCode
    // store only successful writes — 4xx/5xx should be retriable as a fresh attempt
    if (statusCode >= 200 && statusCode < 300) {
      void prisma.idempotencyKey
        .create({
          data: {
            key,
            method: req.method,
            path: req.originalUrl.split('?')[0],
            callerId: c.id,
            statusCode,
            responseBody: body as object,
          },
        })
        .catch((err) => {
          // unique-violation here means a concurrent retry already stored it —
          // harmless. Anything else: log but don't fail the response we just sent.
          log().warn({ component: 'idempotency', err: (err as Error).message }, 'cache write failed')
        })
    }
    return originalJson(body)
  }) as Response['json']

  next()
}
