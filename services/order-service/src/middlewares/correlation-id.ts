// distributed tracing seed: every request gets an x-request-id, propagated to downstream services later.
// Phase 17 — also seeds AsyncLocalStorage so structured-logger calls auto-stamp the id.
import { randomUUID } from 'node:crypto'
import type { Request, Response, NextFunction } from 'express'
import { als, log } from '../observability/logger'

declare global {
  namespace Express {
    interface Request {
      id: string
    }
  }
}

export function correlationId(req: Request, res: Response, next: NextFunction) {
  const incoming = req.headers['x-request-id']
  req.id = typeof incoming === 'string' && incoming.length > 0 ? incoming : randomUUID()
  res.setHeader('x-request-id', req.id)

  // Run the rest of the request inside an AsyncLocalStorage frame so log()
  // anywhere downstream auto-includes requestId without an explicit param.
  als.run({ requestId: req.id }, () => {
    const start = Date.now()
    log().info({ method: req.method, path: req.originalUrl }, 'request received')
    res.on('finish', () => {
      log().info(
        {
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
          durationMs: Date.now() - start,
        },
        'request completed',
      )
    })
    next()
  })
}
