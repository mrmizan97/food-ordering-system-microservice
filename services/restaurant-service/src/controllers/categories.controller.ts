// Block B — HTTP layer for menu-item categories nested under /restaurants/:restaurantId/categories.
//
// reads are public (browse the menu);
// writes require ownership of the parent restaurant or ADMIN.
import type { Request, Response } from 'express'
import { categoriesService } from '../services/categories.service'
import { restaurantsService } from '../services/restaurants.service'
import { parseId } from '../utils/parse-id'
import { requireOwnerOrAdmin } from '../utils/caller'
import { NotFound, BadRequest } from '../utils/http-error'

async function gateOnRestaurantOwnership(req: Request): Promise<number> {
  const restaurantId = parseId(req.params.restaurantId)
  const ownerId = await restaurantsService.findOwnerId(restaurantId)
  if (ownerId === null) throw NotFound('restaurant not found')
  requireOwnerOrAdmin(req, ownerId)
  return restaurantId
}

export const categoriesController = {
  async list(req: Request, res: Response) {
    const restaurantId = parseId(req.params.restaurantId)
    res.json(await categoriesService.listForRestaurant(restaurantId))
  },

  async create(req: Request, res: Response) {
    const restaurantId = await gateOnRestaurantOwnership(req)
    res.status(201).json(await categoriesService.create(restaurantId, req.body))
  },

  async update(req: Request, res: Response) {
    await gateOnRestaurantOwnership(req)
    const id = parseId(req.params.id)
    const cat = await categoriesService.getById(id)
    // a category found under a different restaurant in the URL — refuse rather than
    // letting the owner of restaurant A patch a category of restaurant B.
    const restaurantIdInUrl = parseId(req.params.restaurantId)
    if (cat.restaurantId !== restaurantIdInUrl) throw BadRequest('category does not belong to that restaurant')
    res.json(await categoriesService.update(id, req.body))
  },

  async remove(req: Request, res: Response) {
    await gateOnRestaurantOwnership(req)
    const id = parseId(req.params.id)
    const cat = await categoriesService.getById(id)
    const restaurantIdInUrl = parseId(req.params.restaurantId)
    if (cat.restaurantId !== restaurantIdInUrl) throw BadRequest('category does not belong to that restaurant')
    await categoriesService.remove(id)
    res.status(204).end()
  },
}
