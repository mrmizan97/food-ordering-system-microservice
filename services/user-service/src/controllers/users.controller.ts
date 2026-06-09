// thin HTTP layer — parse params, call the service, return a response
import type { Request, Response } from 'express'
import { usersService } from '../services/users.service'
import { parseId } from '../utils/parse-id'

export const usersController = {
  async create(req: Request, res: Response) {
    const user = await usersService.create(req.body)
    res.status(201).json(user)
  },

  async list(_req: Request, res: Response) {
    res.json(await usersService.list())
  },

  async getById(req: Request, res: Response) {
    res.json(await usersService.getById(parseId(req.params.id)))
  },

  async update(req: Request, res: Response) {
    res.json(await usersService.update(parseId(req.params.id), req.body))
  },

  async remove(req: Request, res: Response) {
    await usersService.remove(parseId(req.params.id))
    res.status(204).end()
  },
}
