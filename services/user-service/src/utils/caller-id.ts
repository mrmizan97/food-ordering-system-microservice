// the gateway has already verified the JWT and set x-user-id to the authenticated user's id.
// downstream services trust this header because the gateway is the only ingress (see ARCHITECTURE §3).
// any request that lacks it has bypassed the gateway and must be rejected as unauthenticated.
import type { Request } from 'express'
import { HttpError } from './http-error'

export function callerId(req: Request): number {
  const raw = req.headers['x-user-id']
  const value = Array.isArray(raw) ? raw[0] : raw
  const id = Number(value)
  if (!value || !Number.isInteger(id) || id <= 0) {
    throw new HttpError(401, 'missing caller identity')
  }
  return id
}
