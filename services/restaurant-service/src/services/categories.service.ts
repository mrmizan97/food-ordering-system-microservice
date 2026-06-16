// Block B — business logic for menu-item categories.
//
// Listing is public (any signed-in caller can see the menu); writes are
// gated by the controller to the restaurant's owner.
import { prisma } from '../config/db'
import type { CreateCategoryInput, UpdateCategoryInput } from '../schemas/categories.schema'
import { NotFound } from '../utils/http-error'

export const categoriesService = {
  listForRestaurant(restaurantId: number) {
    return prisma.menuItemCategory.findMany({
      where: { restaurantId },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    })
  },

  async getById(id: number) {
    const cat = await prisma.menuItemCategory.findUnique({ where: { id } })
    if (!cat) throw NotFound('category not found')
    return cat
  },

  create(restaurantId: number, data: CreateCategoryInput) {
    return prisma.menuItemCategory.create({ data: { ...data, restaurantId } })
  },

  update(id: number, data: UpdateCategoryInput) {
    return prisma.menuItemCategory.update({ where: { id }, data })
  },

  remove(id: number) {
    return prisma.menuItemCategory.delete({ where: { id } })
  },
}
