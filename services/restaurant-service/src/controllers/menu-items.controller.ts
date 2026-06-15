// thin HTTP layer for menu items — nested create/list under a restaurant, flat get/update/delete by id.
// reads = public (browse). writes = owner-of-parent-restaurant or ADMIN.
import type { Request, Response } from 'express'
import { menuItemsService } from '../services/menu-items.service'
import { restaurantsService } from '../services/restaurants.service'
import { parseId } from '../utils/parse-id'
import { requireOwnerOrAdmin } from '../utils/caller'
import { NotFound } from '../utils/http-error'

export const menuItemsController = {
  async createForRestaurant(req: Request, res: Response) {
    const restaurantId = parseId(req.params.id)
    const ownerId = await restaurantsService.findOwnerId(restaurantId)
    if (ownerId === null) throw NotFound('restaurant not found')
    requireOwnerOrAdmin(req, ownerId)
    const item = await menuItemsService.create(restaurantId, req.body)
    res.status(201).json(item)
  },

  async listForRestaurant(req: Request, res: Response) {
    res.json(await menuItemsService.listForRestaurant(parseId(req.params.id)))
  },

  async getById(req: Request, res: Response) {
    res.json(await menuItemsService.getById(parseId(req.params.id)))
  },

  async update(req: Request, res: Response) {
    const id = parseId(req.params.id)
    const ownerId = await menuItemsService.findOwnerOf(id)
    if (ownerId === null) throw NotFound('menu item not found')
    requireOwnerOrAdmin(req, ownerId)
    res.json(await menuItemsService.update(id, req.body))
  },

  async remove(req: Request, res: Response) {
    const id = parseId(req.params.id)
    const ownerId = await menuItemsService.findOwnerOf(id)
    if (ownerId === null) throw NotFound('menu item not found')
    requireOwnerOrAdmin(req, ownerId)
    await menuItemsService.remove(id)
    res.status(204).end()
  },
}
