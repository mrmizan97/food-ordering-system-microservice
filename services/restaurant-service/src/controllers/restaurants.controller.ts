// thin HTTP layer — parse params, enforce authz, call the service, return a response.
// reads = public (browse). writes = owner-of-this-restaurant or ADMIN.
import type { Request, Response } from 'express'
import { restaurantsService } from '../services/restaurants.service'
import { listRestaurantsFilterSchema } from '../schemas/restaurants.schema'
import { parseId } from '../utils/parse-id'
import { requireRole, requireOwnerOrAdmin } from '../utils/caller'
import { BadRequest, NotFound } from '../utils/http-error'

export const restaurantsController = {
  async create(req: Request, res: Response) {
    // only owners can stand up restaurants; admin can do anything
    const c = requireRole(req, 'RESTAURANT_OWNER')
    // non-admin callers can't open a restaurant under someone else's id (anti-spoofing in body)
    const ownerId = c.role === 'ADMIN' ? Number(req.body.ownerId) : c.id
    const restaurant = await restaurantsService.create({ ...req.body, ownerId })
    res.status(201).json(restaurant)
  },

  async list(req: Request, res: Response) {
    // browse is public — gateway already required a token, that's enough.
    // Block B — parses ?cuisine, ?openNow, ?minRating; rejects bad shapes with 400.
    const parsed = listRestaurantsFilterSchema.safeParse(req.query)
    if (!parsed.success) {
      throw BadRequest(parsed.error.issues[0]?.message ?? 'invalid filter')
    }
    res.json(await restaurantsService.list(parsed.data))
  },

  async getById(req: Request, res: Response) {
    res.json(await restaurantsService.getById(parseId(req.params.id)))
  },

  async update(req: Request, res: Response) {
    const id = parseId(req.params.id)
    const ownerId = await restaurantsService.findOwnerId(id)
    if (ownerId === null) throw NotFound('restaurant not found')
    requireOwnerOrAdmin(req, ownerId)
    res.json(await restaurantsService.update(id, req.body))
  },

  async remove(req: Request, res: Response) {
    const id = parseId(req.params.id)
    const ownerId = await restaurantsService.findOwnerId(id)
    if (ownerId === null) throw NotFound('restaurant not found')
    requireOwnerOrAdmin(req, ownerId)
    await restaurantsService.remove(id)
    res.status(204).end()
  },
}
