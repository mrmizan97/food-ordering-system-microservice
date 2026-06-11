// business logic — owns the data, knows nothing about HTTP
import { prisma } from '../config/db'
import type { CreateUserInput, UpdateUserInput } from '../schemas/users.schema'
import { NotFound } from '../utils/http-error'
import { toPublicUser } from '../utils/to-public-user'

export const usersService = {
  async create(data: CreateUserInput) {
    return toPublicUser(await prisma.user.create({ data }))
  },

  async list() {
    const users = await prisma.user.findMany({ orderBy: { createdAt: 'desc' } })
    return users.map(toPublicUser)
  },

  async getById(id: number) {
    const user = await prisma.user.findUnique({ where: { id } })
    if (!user) throw NotFound('user not found')
    return toPublicUser(user)
  },

  async update(id: number, data: UpdateUserInput) {
    return toPublicUser(await prisma.user.update({ where: { id }, data }))
  },

  remove(id: number) {
    return prisma.user.delete({ where: { id } })
  },
}
