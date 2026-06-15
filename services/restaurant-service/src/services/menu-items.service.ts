// business logic for menu items — bound to a parent restaurant via restaurantId.
// the parent is verified up-front so create returns a clean 404 instead of a P2003 from the FK.
import { prisma } from '../config/db'
import type { CreateMenuItemInput, UpdateMenuItemInput } from '../schemas/menu-items.schema'
import { NotFound } from '../utils/http-error'

export const menuItemsService = {
  async create(restaurantId: number, data: CreateMenuItemInput) {
    const restaurant = await prisma.restaurant.findUnique({ where: { id: restaurantId } })
    if (!restaurant) throw NotFound('restaurant not found')
    return prisma.menuItem.create({ data: { ...data, restaurantId } })
  },

  async listForRestaurant(restaurantId: number) {
    const restaurant = await prisma.restaurant.findUnique({ where: { id: restaurantId } })
    if (!restaurant) throw NotFound('restaurant not found')
    return prisma.menuItem.findMany({
      where: { restaurantId },
      orderBy: { createdAt: 'desc' },
    })
  },

  async getById(id: number) {
    const item = await prisma.menuItem.findUnique({ where: { id } })
    if (!item) throw NotFound('menu item not found')
    return item
  },

  // controllers use this for ownership: a menu item's owner is its restaurant's owner
  async findOwnerOf(id: number): Promise<number | null> {
    const item = await prisma.menuItem.findUnique({
      where: { id },
      select: { restaurant: { select: { ownerId: true } } },
    })
    return item?.restaurant.ownerId ?? null
  },

  update(id: number, data: UpdateMenuItemInput) {
    return prisma.menuItem.update({ where: { id }, data })
  },

  remove(id: number) {
    return prisma.menuItem.delete({ where: { id } })
  },
}
