// thin HTTP layer — parse params, call the service, return a response
import type { Request, Response } from 'express'
import type { OrderStatus } from '@prisma/client'
import { ordersService } from '../services/orders.service'
import { parseId } from '../utils/parse-id'
import { BadRequest } from '../utils/http-error'

const VALID_STATUSES: ReadonlyArray<OrderStatus> = [
  'PENDING',
  'AWAITING_PAYMENT',
  'CONFIRMED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
]

function parseOptionalIntQuery(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw BadRequest(`${field} must be a single value`)
  const n = Number(value)
  if (!Number.isInteger(n) || n <= 0) throw BadRequest(`${field} must be a positive integer`)
  return n
}

function parseOptionalStatusQuery(value: unknown): OrderStatus | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw BadRequest('status must be a single value')
  if (!VALID_STATUSES.includes(value as OrderStatus)) throw BadRequest('invalid status filter')
  return value as OrderStatus
}

export const ordersController = {
  async create(req: Request, res: Response) {
    const order = await ordersService.create(req.body, { requestId: req.id })
    res.status(201).json(order)
  },

  async list(req: Request, res: Response) {
    res.json(
      await ordersService.list({
        customerId: parseOptionalIntQuery(req.query.customerId, 'customerId'),
        restaurantId: parseOptionalIntQuery(req.query.restaurantId, 'restaurantId'),
        status: parseOptionalStatusQuery(req.query.status),
      }),
    )
  },

  async getById(req: Request, res: Response) {
    res.json(await ordersService.getById(parseId(req.params.id)))
  },

  async updateStatus(req: Request, res: Response) {
    res.json(await ordersService.updateStatus(parseId(req.params.id), req.body.status))
  },
}
