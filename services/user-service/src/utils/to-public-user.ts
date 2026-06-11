// strips secrets before a user row leaves the service — passwordHash must never be serialized.
// applied in JS after the query (not via prisma `select`) so call shapes stay unchanged.
import type { User } from '@prisma/client'

export type PublicUser = Omit<User, 'passwordHash'>

export function toPublicUser(user: User): PublicUser {
  const { passwordHash: _passwordHash, ...publicUser } = user
  return publicUser
}
