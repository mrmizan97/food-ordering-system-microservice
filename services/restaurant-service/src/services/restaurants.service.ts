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

  update(id: number, data: UpdateRestaurantInput) {
    return prisma.restaurant.update({ where: { id }, data })
  },

  remove(id: number) {
    return prisma.restaurant.delete({ where: { id } })
  },
}
