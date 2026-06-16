// Block C — HTTP layer for /cart. The whole surface is self-only — every
// handler reads customerId from caller(req).id, never from body or URL.
//
// /cart/checkout is the convert-to-order action. It delegates to
// ordersService.createFromCart so the order create + outbox enqueue +
// cart conversion all share the same Prisma tx.
import type { Request, Response } from 'express'
import { cartService } from '../services/cart.service'
import { ordersService } from '../services/orders.service'
import { parseId } from '../utils/parse-id'
import { caller, requireRole } from '../utils/caller'

function parseForceQuery(value: unknown): boolean {
  if (value === undefined) return false
  if (Array.isArray(value)) return value.includes('true')
  return value === 'true'
}

export const cartController = {
  async getMine(req: Request, res: Response) {
    const c = caller(req)
    res.json(await cartService.getMine(c.id))
  },

  async addItem(req: Request, res: Response) {
    const c = requireRole(req, 'CUSTOMER')
    const force = parseForceQuery(req.query.force)
    const cart = await cartService.addItem(c.id, req.body, { force })
    res.status(201).json(cart)
  },

  async updateItem(req: Request, res: Response) {
    const c = requireRole(req, 'CUSTOMER')
    const itemId = parseId(req.params.id)
    res.json(await cartService.updateItem(c.id, itemId, req.body.quantity))
  },

  async removeItem(req: Request, res: Response) {
    const c = requireRole(req, 'CUSTOMER')
    const itemId = parseId(req.params.id)
    await cartService.removeItem(c.id, itemId)
    res.status(204).end()
  },

  async clear(req: Request, res: Response) {
    const c = requireRole(req, 'CUSTOMER')
    await cartService.clear(c.id)
    res.status(204).end()
  },

  async checkout(req: Request, res: Response) {
    const c = requireRole(req, 'CUSTOMER')
    const order = await ordersService.createFromCart(c.id, req.body.addressId, {
      requestId: req.id,
    })
    res.status(201).json(order)
  },
}
