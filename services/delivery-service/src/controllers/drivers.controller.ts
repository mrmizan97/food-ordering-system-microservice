import type { Request, Response } from 'express'
import { driversService } from '../services/drivers.service'
import { requireRole } from '../utils/caller'

export const driversController = {
  async getMine(req: Request, res: Response) {
    const c = requireRole(req, 'DELIVERY_AGENT')
    res.json(await driversService.getMine(c.id))
  },

  async goOnline(req: Request, res: Response) {
    const c = requireRole(req, 'DELIVERY_AGENT')
    res.json(await driversService.goOnline(c.id, req.body))
  },

  async goOffline(req: Request, res: Response) {
    const c = requireRole(req, 'DELIVERY_AGENT')
    res.json(await driversService.goOffline(c.id))
  },

  async updateLocation(req: Request, res: Response) {
    const c = requireRole(req, 'DELIVERY_AGENT')
    res.json(await driversService.updateLocation(c.id, req.body))
  },
}
