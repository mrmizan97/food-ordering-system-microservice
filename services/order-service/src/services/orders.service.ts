// business logic — owns the data, knows nothing about HTTP.
// Order creation is the headline cross-service flow (docs/ARCHITECTURE.md §3):
//   1. ask user-service "does this customer exist?"
//   2. ask restaurant-service "is this restaurant open?" + "what's the price of each item?"
//   3. snapshot name + price onto each OrderItem so later menu edits don't rewrite history
//   4. compute totalCents server-side — NEVER trust a total sent by the client
import type { OrderStatus } from '@prisma/client'
import { prisma } from '../config/db'
import { userServiceClient } from '../clients/user-service.client'
import {
  restaurantServiceClient,
  type RemoteMenuItem,
} from '../clients/restaurant-service.client'
import { UpstreamError } from '../clients/http'
import { BadRequest, Conflict, NotFound, ServiceUnavailable } from '../utils/http-error'
import { canTransition } from './order-status'
import type { CreateOrderInput } from '../schemas/orders.schema'
import { publish } from '../events/publisher'

interface CreateOrderContext {
  requestId?: string
}

async function fetchMenuItemOrThrow(
  menuItemId: number,
  restaurantId: number,
  requestId?: string,
): Promise<RemoteMenuItem> {
  const item = await restaurantServiceClient.getMenuItem(menuItemId, requestId)
  if (!item) throw BadRequest(`menu item ${menuItemId} not found`)
  if (item.restaurantId !== restaurantId) {
    throw BadRequest(`menu item ${menuItemId} does not belong to restaurant ${restaurantId}`)
  }
  if (!item.isAvailable) throw Conflict(`menu item ${menuItemId} is not available`)
  return item
}

export const ordersService = {
  async create(input: CreateOrderInput, ctx: CreateOrderContext = {}) {
    try {
      const customer = await userServiceClient.getUser(input.customerId, ctx.requestId)
      if (!customer) throw BadRequest(`customer ${input.customerId} does not exist`)
      if (customer.role !== 'CUSTOMER') {
        throw BadRequest(`user ${input.customerId} is not a customer`)
      }

      const restaurant = await restaurantServiceClient.getRestaurant(
        input.restaurantId,
        ctx.requestId,
      )
      if (!restaurant) throw BadRequest(`restaurant ${input.restaurantId} does not exist`)
      if (!restaurant.isOpen) throw Conflict(`restaurant ${input.restaurantId} is closed`)

      // N+1 by design at this phase — kept simple and explicit. Could become a bulk
      // endpoint on the restaurant-service if the call volume justifies it later.
      const priced = await Promise.all(
        input.items.map(async (i) => {
          const menuItem = await fetchMenuItemOrThrow(i.menuItemId, input.restaurantId, ctx.requestId)
          return {
            menuItemId: menuItem.id,
            nameSnapshot: menuItem.name,
            priceCentsSnapshot: menuItem.priceCents,
            quantity: i.quantity,
          }
        }),
      )

      const totalCents = priced.reduce((sum, i) => sum + i.priceCentsSnapshot * i.quantity, 0)

      const created = await prisma.order.create({
        data: {
          customerId: input.customerId,
          restaurantId: input.restaurantId,
          totalCents,
          items: { create: priced },
        },
        include: { items: true },
      })

      // Phase 4 — the saga is now end-to-end: we publish order.created, payment reacts,
      // and we'll consume payment.succeeded/failed to transition CONFIRMED or CANCELLED.
      // For that final transition to be LEGAL (per the §6 state machine) the order must
      // already be in AWAITING_PAYMENT — so advance it here, right after persisting,
      // before announcing to the rest of the system.
      const order = await prisma.order.update({
        where: { id: created.id },
        data: { status: 'AWAITING_PAYMENT' },
        include: { items: true },
      })

      // Phase 3 — tell the world an order exists. Payment + notification listen for this.
      // publish() never throws — if RabbitMQ is down we log and move on; the order is safe.
      publish(
        {
          type: 'order.created',
          payload: {
            orderId: order.id,
            customerId: order.customerId,
            restaurantId: order.restaurantId,
            totalCents: order.totalCents,
            recipient: customer.email,
          },
        },
        ctx.requestId,
      )

      return order
    } catch (err) {
      if (err instanceof UpstreamError) {
        // turn transport-layer failures into a 503 so the client can retry — the order
        // itself was never persisted, so there is nothing to roll back.
        throw ServiceUnavailable(`${err.service}: ${err.message}`)
      }
      throw err
    }
  },

  list(filters: { customerId?: number; restaurantId?: number; status?: OrderStatus } = {}) {
    return prisma.order.findMany({
      where: {
        customerId: filters.customerId,
        restaurantId: filters.restaurantId,
        status: filters.status,
      },
      orderBy: { createdAt: 'desc' },
      include: { items: true },
    })
  },

  async getById(id: number) {
    const order = await prisma.order.findUnique({ where: { id }, include: { items: true } })
    if (!order) throw NotFound('order not found')
    return order
  },

  async updateStatus(id: number, next: OrderStatus) {
    const current = await prisma.order.findUnique({ where: { id } })
    if (!current) throw NotFound('order not found')
    if (current.status === next) return prisma.order.findUnique({ where: { id }, include: { items: true } })
    if (!canTransition(current.status, next)) {
      throw Conflict(`cannot transition order from ${current.status} to ${next}`)
    }
    return prisma.order.update({
      where: { id },
      data: { status: next },
      include: { items: true },
    })
  },
}
