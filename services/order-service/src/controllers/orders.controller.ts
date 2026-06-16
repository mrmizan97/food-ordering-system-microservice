// thin HTTP layer — parse params, enforce authz, call the service, return a response.
// authz rules:
//   POST   /orders            : CUSTOMER (or ADMIN); customerId forced to caller for non-admin
//   GET    /orders            : ADMIN sees all; CUSTOMER sees own; RESTAURANT_OWNER must pass
//                               restaurantId and own that restaurant
//   GET    /orders/:id        : ADMIN, or the order's customer, or the owner of the order's restaurant
//   PATCH  /orders/:id/status : customer can only CANCEL (from PENDING/AWAITING_PAYMENT); owner can
//                               advance to PREPARING and READY_FOR_PICKUP (the kitchen's responsibility);
//                               driver (handled in delivery-service, Block E) moves OUT_FOR_DELIVERY +
//                               DELIVERED via its own event; ADMIN can apply any legal transition.
import type { Request, Response } from 'express'
import type { OrderStatus } from '@prisma/client'
import { ordersService } from '../services/orders.service'
import { restaurantServiceClient } from '../clients/restaurant-service.client'
import { parseId } from '../utils/parse-id'
import { BadRequest, Forbidden } from '../utils/http-error'
import { caller, requireRole } from '../utils/caller'

const VALID_STATUSES: ReadonlyArray<OrderStatus> = [
  'PENDING',
  'AWAITING_PAYMENT',
  'CONFIRMED',
  'PREPARING',
  'READY_FOR_PICKUP',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
]

// Block D — owners drive PREPARING and READY_FOR_PICKUP; the driver app
// (delivery-service, Block E) is the only thing that can flip an order to
// OUT_FOR_DELIVERY or DELIVERED. ADMIN can override the role gate (still
// bounded by the state machine).
const OWNER_ALLOWED_NEXT: ReadonlySet<OrderStatus> = new Set(['PREPARING', 'READY_FOR_PICKUP'])

// Block H — shared ownership check for the kitchen-display POSTs (/ack, /ready).
// Resolves the order, then re-uses the same gate as PATCH /:id/status: ADMIN
// or the restaurant's actual owner only.
async function assertOwnerOrAdminOnOrder(req: Request, orderId: number) {
  const c = caller(req)
  if (c.role === 'ADMIN') return
  if (c.role !== 'RESTAURANT_OWNER') throw Forbidden('restaurant owners only')
  const order = await ordersService.getById(orderId)
  const remote = await restaurantServiceClient.getRestaurant(order.restaurantId, req.id)
  if (!remote || remote.ownerId !== c.id) throw Forbidden('not your restaurant')
}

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
    const c = requireRole(req, 'CUSTOMER')
    // non-admin callers can't place an order on someone else's behalf;
    // admin must pass an explicit customerId (no implicit self-ordering for admins)
    let customerId: number
    if (c.role === 'ADMIN') {
      customerId = Number(req.body.customerId)
      if (!Number.isInteger(customerId) || customerId <= 0) {
        throw BadRequest('customerId must be a positive integer')
      }
    } else {
      customerId = c.id
    }
    const order = await ordersService.create({ ...req.body, customerId }, { requestId: req.id })
    res.status(201).json(order)
  },

  async list(req: Request, res: Response) {
    const c = caller(req)
    let customerId = parseOptionalIntQuery(req.query.customerId, 'customerId')
    let restaurantId = parseOptionalIntQuery(req.query.restaurantId, 'restaurantId')
    const status = parseOptionalStatusQuery(req.query.status)

    if (c.role === 'CUSTOMER') {
      // scope to self regardless of query
      customerId = c.id
    } else if (c.role === 'RESTAURANT_OWNER') {
      // owner must specify a restaurant; we verify they own it
      if (restaurantId === undefined) throw BadRequest('restaurantId is required for owners')
      const remote = await restaurantServiceClient.getRestaurant(restaurantId, req.id)
      if (!remote || remote.ownerId !== c.id) throw Forbidden('you do not own this restaurant')
    }
    // ADMIN: no scoping
    res.json(await ordersService.list({ customerId, restaurantId, status }))
  },

  async getById(req: Request, res: Response) {
    const c = caller(req)
    const order = await ordersService.getById(parseId(req.params.id))
    if (c.role === 'ADMIN' || c.id === order.customerId) {
      return res.json(order)
    }
    // restaurant owner of this order's restaurant?
    const remote = await restaurantServiceClient.getRestaurant(order.restaurantId, req.id)
    if (remote && remote.ownerId === c.id) return res.json(order)
    throw Forbidden('not your order')
  },

  // Block H — kitchen-display sugar endpoints. POST /orders/:id/ack and
  // /:id/ready let the owner advance the order with one tap instead of
  // composing the generic PATCH /:id/status body. ADMIN works too — same
  // ownership gate as the generic path.
  async ackByOwner(req: Request, res: Response) {
    await assertOwnerOrAdminOnOrder(req, parseId(req.params.id))
    const updated = await ordersService.updateStatus(parseId(req.params.id), 'PREPARING')
    res.json(updated)
  },

  async readyForPickupByOwner(req: Request, res: Response) {
    await assertOwnerOrAdminOnOrder(req, parseId(req.params.id))
    const updated = await ordersService.updateStatus(parseId(req.params.id), 'READY_FOR_PICKUP')
    res.json(updated)
  },

  async updateStatus(req: Request, res: Response) {
    const c = caller(req)
    const next: OrderStatus = req.body.status
    const order = await ordersService.getById(parseId(req.params.id))

    if (c.role === 'ADMIN') {
      // admin can apply any legal transition; the state machine still enforces legality
    } else if (c.role === 'CUSTOMER') {
      if (c.id !== order.customerId) throw Forbidden('not your order')
      if (next !== 'CANCELLED') throw Forbidden('customers can only cancel their order')
      // state machine still rejects late cancellations (DELIVERED → CANCELLED is illegal)
    } else if (c.role === 'RESTAURANT_OWNER') {
      const remote = await restaurantServiceClient.getRestaurant(order.restaurantId, req.id)
      if (!remote || remote.ownerId !== c.id) throw Forbidden('not your restaurant')
      if (!OWNER_ALLOWED_NEXT.has(next)) throw Forbidden('owners can only advance to PREPARING/READY_FOR_PICKUP')
    } else {
      throw Forbidden('forbidden')
    }
    res.json(await ordersService.updateStatus(order.id, next))
  },
}
