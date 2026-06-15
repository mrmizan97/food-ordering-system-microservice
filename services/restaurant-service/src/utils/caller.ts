// authn/authz primitives — read the identity headers the gateway minted after JWT verification.
// `x-user-id` and `x-user-role` are trusted because the gateway is the only ingress and strips
// any client-sent copies (see ARCHITECTURE §3, §9b.10). A request without them has bypassed the
// gateway → 401. A request with them but the wrong role → 403.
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

/** Throws 403 unless the caller has one of the allowed roles. ADMIN is implicit on every check. */
export function requireRole(req: Request, ...allowed: Role[]): Caller {
  const c = caller(req)
  if (c.role === 'ADMIN' || allowed.includes(c.role)) return c
  throw new HttpError(403, 'forbidden')
}

/** Throws 403 unless the caller is the resource owner or ADMIN. */
export function requireOwnerOrAdmin(req: Request, resourceOwnerId: number): Caller {
  const c = caller(req)
  if (c.role === 'ADMIN' || c.id === resourceOwnerId) return c
  throw new HttpError(403, 'forbidden')
}
