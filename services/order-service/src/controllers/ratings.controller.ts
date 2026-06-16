// Block G — HTTP layer for /orders/:id/rate.
//
// authz: caller must be a CUSTOMER (the service then re-checks they are THIS
// order's customer). ADMIN can rate on behalf of a customer for support flows.
import type { Request, Response } from 'express'
import { ratingsService } from '../services/ratings.service'
import { parseId } from '../utils/parse-id'
import { requireRole } from '../utils/caller'

export const ratingsController = {
  async create(req: Request, res: Response) {
    const c = requireRole(req, 'CUSTOMER')
    const orderId = parseId(req.params.id)
    const rating = await ratingsService.create(orderId, req.body, {
      callerId: c.id,
      requestId: req.id,
    })
    res.status(201).json(rating)
  },

  async getByOrderId(req: Request, res: Response) {
    const orderId = parseId(req.params.id)
    res.json(await ratingsService.getByOrderId(orderId))
  },
}
