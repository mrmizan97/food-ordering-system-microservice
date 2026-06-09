// wraps async route handlers so thrown/rejected errors reach the error middleware instead of crashing
import type { Request, Response, NextFunction, RequestHandler } from 'express'

export const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next)
  }
