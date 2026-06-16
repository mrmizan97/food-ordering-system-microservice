// business logic — owns the data, knows nothing about HTTP
import { prisma } from '../config/db'
import type {
  CreateRestaurantInput,
  ListRestaurantsFilter,
  UpdateRestaurantInput,
} from '../schemas/restaurants.schema'
import { NotFound } from '../utils/http-error'

export const restaurantsService = {
  create(data: CreateRestaurantInput) {
    return prisma.restaurant.create({ data })
  },

  // Block B — `where` is built from optional filters so an unfiltered call still
  // returns everything (back-compat). Indexes on cuisine + isOpen keep this cheap.
  list(filter: ListRestaurantsFilter = {}) {
    const where: Record<string, unknown> = {}
    if (filter.cuisine !== undefined) where.cuisine = filter.cuisine
    if (filter.openNow === true) where.isOpen = true
    if (filter.minRating !== undefined) where.rating = { gte: filter.minRating }
    return prisma.restaurant.findMany({ where, orderBy: { createdAt: 'desc' } })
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
