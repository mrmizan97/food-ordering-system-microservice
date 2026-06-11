// authentication logic — password hashing, credential checks, token issuance
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import type { User } from '@prisma/client'
import { prisma } from '../config/db'
import { env } from '../config/env'
import type { RegisterInput, LoginInput } from '../schemas/auth.schema'
import { Unauthorized } from '../utils/http-error'
import { toPublicUser } from '../utils/to-public-user'

// claims the gateway relies on to set x-user-id / x-user-role on proxied requests
function signToken(user: User) {
  return jwt.sign({ sub: String(user.id), role: user.role, email: user.email }, env.JWT_SECRET, {
    expiresIn: '1d',
  })
}

export const authService = {
  async register({ password, ...data }: RegisterInput) {
    const passwordHash = await bcrypt.hash(password, 10)
    // no email pre-check: the unique index raises P2002, which the error handler maps to 409
    const user = await prisma.user.create({ data: { ...data, passwordHash } })
    return { token: signToken(user), user: toPublicUser(user) }
  },

  async login({ email, password }: LoginInput) {
    const user = await prisma.user.findUnique({ where: { email } })
    // one message for every failure mode (unknown email, legacy no-password user, wrong
    // password) so callers can't enumerate accounts
    if (!user || !user.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
      throw Unauthorized('invalid credentials')
    }
    return { token: signToken(user), user: toPublicUser(user) }
  },
}
