// edge authentication — verify the JWT once here so downstream services can trust the
// x-user-id / x-user-role headers the proxy mints instead of re-verifying tokens themselves.
import jwt from 'jsonwebtoken'
import type { Request, Response, NextFunction } from 'express'

declare global {
  namespace Express {
    interface Request {
      user?: { id: string; role: string }
    }
  }
}

// the only routes a client may hit without a token: how you get a token in the first place.
// (/health is declared before this middleware in app.ts, so it never reaches here.)
const PUBLIC = new Set(['POST /auth/register', 'POST /auth/login'])

export function makeAuth() {
  // fail fast at boot — a gateway running without a secret could never verify anything
  const secret = process.env.JWT_SECRET
  if (!secret) {
    throw new Error('JWT_SECRET is required')
  }

  return function auth(req: Request, res: Response, next: NextFunction) {
    if (PUBLIC.has(`${req.method} ${req.path}`)) return next()

    const header = req.headers.authorization
    if (!header || !header.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'missing token' })
    }

    try {
      // pin the algorithm: accepting whatever the token's header claims is how
      // algorithm-confusion attacks start, even if HMAC variants are harmless today
      const payload = jwt.verify(header.slice('Bearer '.length), secret, {
        algorithms: ['HS256'],
      }) as jwt.JwtPayload
      // only the claims the proxy forwards — the upstream re-fetches anything else it needs
      req.user = { id: String(payload.sub), role: String(payload.role) }
      next()
    } catch {
      return res.status(401).json({ error: 'invalid token' })
    }
  }
}
