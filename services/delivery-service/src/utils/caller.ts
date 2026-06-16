// Identity headers minted by the gateway. Same shape as the other services.
import type { Request } from 'express'
import { HttpError } from './http-error'

export type Role = 'CUSTOMER' | 'RESTAURANT_OWNER' | 'DELIVERY_AGENT' | 'ADMIN'

const ROLES: ReadonlySet<Role> = new Set(['CUSTOMER', 'RESTAURANT_OWNER', 'DELIVERY_AGENT', 'ADMIN'])

export interface Caller {
  id: number
  role: Role
}

export function caller(req: Request): Caller {
  const rawId = req.headers['x-user-id']
  const rawRole = req.headers['x-user-role']
  const idValue = Array.isArray(rawId) ? rawId[0] : rawId
  const roleValue = Array.isArray(rawRole) ? rawRole[0] : rawRole
  const id = Number(idValue)
  if (!idValue || !Number.isInteger(id) || id <= 0) {
    throw new HttpError(401, 'missing caller identity')
  }
  if (!roleValue || !ROLES.has(roleValue as Role)) {
    throw new HttpError(401, 'missing caller role')
  }
  return { id, role: roleValue as Role }
}

export function requireRole(req: Request, ...allowed: Role[]): Caller {
  const c = caller(req)
  if (c.role === 'ADMIN' || allowed.includes(c.role)) return c
  throw new HttpError(403, 'forbidden')
}
