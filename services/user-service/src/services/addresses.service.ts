// Block A — business logic for saved addresses.
//
// One invariant matters: at most ONE address per user can be isDefault=true.
// Whenever the caller creates or updates an address with isDefault=true, we
// flip every OTHER address of the same user back to false in the same
// transaction. The DB layer doesn't enforce this — a partial unique index
// would, but the Prisma ergonomics around partial indexes are noisy and the
// write path is low-traffic, so the service-layer enforcement is the
// simpler and equally-correct choice.
import { prisma } from '../config/db'
import type { CreateAddressInput, UpdateAddressInput } from '../schemas/addresses.schema'
import { NotFound } from '../utils/http-error'

export const addressesService = {
  list(userId: number) {
    return prisma.address.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    })
  },

  async getById(userId: number, id: number) {
    const addr = await prisma.address.findUnique({ where: { id } })
    if (!addr || addr.userId !== userId) throw NotFound('address not found')
    return addr
  },

  async create(userId: number, data: CreateAddressInput) {
    // first-ever address for a user becomes their default automatically; otherwise
    // honour the caller-supplied isDefault flag.
    const existingCount = await prisma.address.count({ where: { userId } })
    const isDefault = data.isDefault ?? existingCount === 0

    return prisma.$transaction(async (tx) => {
      if (isDefault) {
        await tx.address.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        })
      }
      return tx.address.create({
        data: { ...data, isDefault, userId },
      })
    })
  },

  async update(userId: number, id: number, data: UpdateAddressInput) {
    // ownership check before write — keeps the "you can only touch your own addresses"
    // rule out of the controller so the service is safe to reuse if we ever add an
    // admin path.
    await this.getById(userId, id)

    return prisma.$transaction(async (tx) => {
      if (data.isDefault === true) {
        await tx.address.updateMany({
          where: { userId, isDefault: true, NOT: { id } },
          data: { isDefault: false },
        })
      }
      return tx.address.update({ where: { id }, data })
    })
  },

  async remove(userId: number, id: number) {
    await this.getById(userId, id)
    return prisma.address.delete({ where: { id } })
  },
}
