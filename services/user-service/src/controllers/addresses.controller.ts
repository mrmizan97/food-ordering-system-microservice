// Block A — HTTP layer for /users/me/addresses.
//
// authz: the entire surface is "self-only" — the caller's userId comes from
// the gateway-minted x-user-id header, never from the URL or body. ADMIN can
// inspect any user's addresses via /users/:userId/addresses if we ever add
// that route, but it's deliberately out of scope today: there's no admin
// flow that needs it.
import type { Request, Response } from 'express'
import { addressesService } from '../services/addresses.service'
import { parseId } from '../utils/parse-id'
import { caller } from '../utils/caller'

export const addressesController = {
  async list(req: Request, res: Response) {
    const c = caller(req)
    res.json(await addressesService.list(c.id))
  },

  async create(req: Request, res: Response) {
    const c = caller(req)
    const addr = await addressesService.create(c.id, req.body)
    res.status(201).json(addr)
  },

  async getById(req: Request, res: Response) {
    const c = caller(req)
    res.json(await addressesService.getById(c.id, parseId(req.params.id)))
  },

  async update(req: Request, res: Response) {
    const c = caller(req)
    res.json(await addressesService.update(c.id, parseId(req.params.id), req.body))
  },

  async remove(req: Request, res: Response) {
    const c = caller(req)
    await addressesService.remove(c.id, parseId(req.params.id))
    res.status(204).end()
  },
}
