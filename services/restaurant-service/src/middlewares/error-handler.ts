// single place to translate thrown errors into HTTP responses
import type { Request, Response, NextFunction } from 'express'
import { Prisma } from '@prisma/client'
import { HttpError } from '../utils/http-error'
import { log } from '../observability/logger'

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message })
  }

  // body-parser rejects malformed JSON with a SyntaxError carrying status 400
  if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
    return res.status(400).json({ error: 'malformed JSON body' })
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'not found' })
    if (err.code === 'P2003') return res.status(404).json({ error: 'related record not found' })
    if (err.code === 'P2002') return res.status(409).json({ error: 'unique constraint violation' })
  }

  log().error({ err: err instanceof Error ? err.message : String(err) }, 'unhandled error')
  res.status(500).json({ error: 'internal server error' })
}
