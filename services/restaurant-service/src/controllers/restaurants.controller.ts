// thin HTTP layer — parse params, call the service, return a response
import type { Request, Response } from 'express'
import { restaurantsService } from '../services/restaurants.service'
import { parseId } from '../utils/parse-id'

export const restaurantsController = {
  async create(req: Request, res: Response) {
    const restaurant = await restaurantsService.create(req.body)
    res.status(201).json(restaurant)
  },

  async list(_req: Request, res: Response) {
    res.json(await restaurantsService.list())
  },

  async getById(req: Request, res: Response) {
    res.json(await restaurantsService.getById(parseId(req.params.id)))
  },

  async update(req: Request, res: Response) {
    res.json(await restaurantsService.update(parseId(req.params.id), req.body))
  },

  async remove(req: Request, res: Response) {
    await restaurantsService.remove(parseId(req.params.id))
    res.status(204).end()
  },
}
