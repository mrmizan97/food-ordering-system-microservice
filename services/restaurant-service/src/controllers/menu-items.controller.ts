// thin HTTP layer for menu items — nested create/list under a restaurant, flat get/update/delete by id
import type { Request, Response } from 'express'
import { menuItemsService } from '../services/menu-items.service'
import { parseId } from '../utils/parse-id'

export const menuItemsController = {
  async createForRestaurant(req: Request, res: Response) {
    const item = await menuItemsService.create(parseId(req.params.id), req.body)
    res.status(201).json(item)
  },

  async listForRestaurant(req: Request, res: Response) {
    res.json(await menuItemsService.listForRestaurant(parseId(req.params.id)))
  },

  async getById(req: Request, res: Response) {
    res.json(await menuItemsService.getById(parseId(req.params.id)))
  },

  async update(req: Request, res: Response) {
    res.json(await menuItemsService.update(parseId(req.params.id), req.body))
  },

  async remove(req: Request, res: Response) {
    await menuItemsService.remove(parseId(req.params.id))
    res.status(204).end()
  },
}
