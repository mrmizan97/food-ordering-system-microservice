// distributed tracing seed: every request gets an x-request-id, propagated to downstream services later
import { randomUUID } from 'node:crypto'
import type { Request, Response, NextFunction } from 'express'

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
  next()
}
