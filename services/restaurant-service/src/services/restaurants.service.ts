// business logic — owns the data, knows nothing about HTTP
import { prisma } from '../config/db'
import type { CreateRestaurantInput, UpdateRestaurantInput } from '../schemas/restaurants.schema'
import { NotFound } from '../utils/http-error'

export const restaurantsService = {
  create(data: CreateRestaurantInput) {
    return prisma.restaurant.create({ data })
  },

  list() {
    return prisma.restaurant.findMany({ orderBy: { createdAt: 'desc' } })
  },

  async getById(id: number) {
    const restaurant = await prisma.restaurant.findUnique({ where: { id } })
    if (!restaurant) throw NotFound('restaurant not found')
    return restaurant
  },

  // controllers use this for ownership checks before update/delete; returns null on miss
  async findOwnerId(id: number): Promise<number | null> {
    const r = await prisma.restaurant.findUnique({ where: { id }, select: { ownerId: true } })
    return r?.ownerId ?? null
  },

  update(id: number, data: UpdateRestaurantInput) {
    return prisma.restaurant.update({ where: { id }, data })
  },

  remove(id: number) {
    return prisma.restaurant.delete({ where: { id } })
  },
}
