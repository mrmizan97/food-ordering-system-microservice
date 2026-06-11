// thin HTTP layer — call the auth service, return a response
import type { Request, Response } from 'express'
import { authService } from '../services/auth.service'

export const authController = {
  async register(req: Request, res: Response) {
    res.status(201).json(await authService.register(req.body))
  },

  async login(req: Request, res: Response) {
    res.json(await authService.login(req.body))
  },
}
