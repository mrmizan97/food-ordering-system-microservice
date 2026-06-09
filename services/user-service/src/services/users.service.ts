// business logic — owns the data, knows nothing about HTTP
import { prisma } from '../config/db'
import type { CreateUserInput, UpdateUserInput } from '../schemas/users.schema'
import { NotFound } from '../utils/http-error'

export const usersService = {
  create(data: CreateUserInput) {
    return prisma.user.create({ data })
  },

  list() {
    return prisma.user.findMany({ orderBy: { createdAt: 'desc' } })
  },

  async getById(id: number) {
    const user = await prisma.user.findUnique({ where: { id } })
    if (!user) throw NotFound('user not found')
    return user
  },

  update(id: number, data: UpdateUserInput) {
    return prisma.user.update({ where: { id }, data })
  },

  remove(id: number) {
    return prisma.user.delete({ where: { id } })
  },
}
