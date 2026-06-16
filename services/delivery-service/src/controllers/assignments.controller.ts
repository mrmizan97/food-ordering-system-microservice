import type { Request, Response } from 'express'
import { assignmentsService } from '../services/assignments.service'
import { parseId } from '../utils/parse-id'
import { requireRole } from '../utils/caller'

export const assignmentsController = {
  async getById(req: Request, res: Response) {
    const c = requireRole(req, 'DELIVERY_AGENT')
    res.json(await assignmentsService.getOwnedAssignment(c.id, parseId(req.params.id)))
  },

  async accept(req: Request, res: Response) {
    const c = requireRole(req, 'DELIVERY_AGENT')
    res.json(await assignmentsService.accept(c.id, parseId(req.params.id)))
  },

  async decline(req: Request, res: Response) {
    const c = requireRole(req, 'DELIVERY_AGENT')
    const result = await assignmentsService.decline(c.id, parseId(req.params.id), {
      requestId: req.id,
    })
    res.json(result)
  },

  async pickedUp(req: Request, res: Response) {
    const c = requireRole(req, 'DELIVERY_AGENT')
    res.json(
      await assignmentsService.markPickedUp(c.id, parseId(req.params.id), { requestId: req.id }),
    )
  },

  async delivered(req: Request, res: Response) {
    const c = requireRole(req, 'DELIVERY_AGENT')
    res.json(
      await assignmentsService.markDelivered(c.id, parseId(req.params.id), { requestId: req.id }),
    )
  },
}
