// thin HTTP layer — parse params, call the service, return a response
import type { Request, Response } from 'express'
import { notificationsService } from '../services/notifications.service'
import { parseId } from '../utils/parse-id'
import { caller } from '../utils/caller'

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

  // Block I — customer-facing feed (GET /notifications/me) and mark-as-read.
  // Always scoped to the caller; never accepts a customerId in the URL or body.
  async listMine(req: Request, res: Response) {
    const c = caller(req)
    res.json(await notificationsService.listForCustomer(c.id))
  },

  async markRead(req: Request, res: Response) {
    const c = caller(req)
    res.json(await notificationsService.markRead(c.id, parseId(req.params.id)))
  },
}
