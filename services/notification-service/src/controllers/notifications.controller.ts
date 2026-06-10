// thin HTTP layer — parse params, call the service, return a response
import type { Request, Response } from 'express'
import { notificationsService } from '../services/notifications.service'
import { parseId } from '../utils/parse-id'

export const notificationsController = {
  async create(req: Request, res: Response) {
    const notification = await notificationsService.create(req.body)
    res.status(201).json(notification)
  },

  async list(_req: Request, res: Response) {
    res.json(await notificationsService.list())
  },

  async getById(req: Request, res: Response) {
    res.json(await notificationsService.getById(parseId(req.params.id)))
  },

  async update(req: Request, res: Response) {
    res.json(await notificationsService.update(parseId(req.params.id), req.body))
  },

  async remove(req: Request, res: Response) {
    await notificationsService.remove(parseId(req.params.id))
    res.status(204).end()
  },
}
