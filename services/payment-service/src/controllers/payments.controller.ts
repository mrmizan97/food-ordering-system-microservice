// thin HTTP layer — parse params, call the service, return a response
import type { Request, Response } from 'express'
import { paymentsService } from '../services/payments.service'
import { parseId } from '../utils/parse-id'
import { BadRequest } from '../utils/http-error'

const parseOrderIdQuery = (raw: unknown): number | undefined => {
  if (raw === undefined) return undefined
  if (typeof raw !== 'string') throw BadRequest('orderId must be a positive integer')
  const n = Number(raw)
  if (!Number.isInteger(n) || n <= 0) throw BadRequest('orderId must be a positive integer')
  return n
}

export const paymentsController = {
  async create(req: Request, res: Response) {
    const payment = await paymentsService.create(req.body)
    res.status(201).json(payment)
  },

  async list(req: Request, res: Response) {
    res.json(await paymentsService.list(parseOrderIdQuery(req.query.orderId)))
  },

  async getById(req: Request, res: Response) {
    res.json(await paymentsService.getById(parseId(req.params.id)))
  },

  async update(req: Request, res: Response) {
    res.json(await paymentsService.update(parseId(req.params.id), req.body))
  },

  async remove(req: Request, res: Response) {
    await paymentsService.remove(parseId(req.params.id))
    res.status(204).end()
  },
}
