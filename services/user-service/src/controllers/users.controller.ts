// thin HTTP layer — parse params, enforce authz, call the service, return a response.
// authz lives here (not in the service) because it depends on HTTP-shaped identity
// (the x-user-id / x-user-role headers minted by the gateway).
import type { Request, Response } from 'express'
import { usersService } from '../services/users.service'
import { parseId } from '../utils/parse-id'
import { caller, requireRole, requireSelfOrAdmin } from '../utils/caller'

export const usersController = {
  async create(req: Request, res: Response) {
    // direct creation bypasses bcrypt — must be admin-only (the public path is /auth/register)
    requireRole(req, /* admin implicit */)
    const user = await usersService.create(req.body)
    res.status(201).json(user)
  },

  async list(req: Request, res: Response) {
    requireRole(req, /* admin only */)
    res.json(await usersService.list())
  },

  async getById(req: Request, res: Response) {
    const targetId = parseId(req.params.id)
    requireSelfOrAdmin(req, targetId)
    res.json(await usersService.getById(targetId))
  },

  async update(req: Request, res: Response) {
    const targetId = parseId(req.params.id)
    requireSelfOrAdmin(req, targetId)
    res.json(await usersService.update(targetId, req.body))
  },

  async remove(req: Request, res: Response) {
    const targetId = parseId(req.params.id)
    requireSelfOrAdmin(req, targetId)
    await usersService.remove(targetId)
    res.status(204).end()
  },

  // /me endpoints exist so the client never has to know its own id —
  // the gateway puts it in x-user-id after verifying the JWT.
  async getMe(req: Request, res: Response) {
    res.json(await usersService.getById(caller(req).id))
  },

  async updateMe(req: Request, res: Response) {
    res.json(await usersService.update(caller(req).id, req.body))
  },
}
