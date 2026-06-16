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
import { enqueueOutbox } from '../events/outbox'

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

      // Phase 9 — single DB transaction:
      //   1. create the Order in AWAITING_PAYMENT (saga §6 requires this state)
      //   2. enqueue the order.created event in the outbox table
      // Either both happen or neither does — the broker is no longer in the
      // commit path, so a process crash or broker outage cannot lose the event.
      const order = await prisma.$transaction(async (tx) => {
        const created = await tx.order.create({
          data: {
            customerId: input.customerId,
            restaurantId: input.restaurantId,
            totalCents,
            status: 'AWAITING_PAYMENT',
            items: { create: priced },
          },
          include: { items: true },
        })
        await enqueueOutbox(
          tx,
          {
            type: 'order.created',
            payload: {
              orderId: created.id,
              customerId: created.customerId,
              restaurantId: created.restaurantId,
              totalCents: created.totalCents,
              recipient: customer.email,
            },
          },
          ctx.requestId,
        )
        return created
      })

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

  /**
   * Phase 9 — saga-only: transition AWAITING_PAYMENT → CONFIRMED **and** enqueue
   * order.confirmed in the same DB tx. Returns the updated order, or `null` if the
   * order was already in CONFIRMED (idempotent redelivery — no second event).
   *
   * Other illegal moves still throw Conflict so the consumer can swallow it.
   */
  async confirmAndAnnounce(
    id: number,
    inboundEventId?: string,
    requestId?: string,
  ) {
    return prisma.$transaction(async (tx) => {
      // Phase 9 — idempotent consumer ledger: record the inbound eventId BEFORE
      // the side effect. A duplicate redelivery hits the PK and we treat that
      // as "already processed" and bail.
      if (inboundEventId) {
        try {
          await tx.processedEvent.create({
            data: { eventId: inboundEventId, type: 'payment.succeeded' },
          })
        } catch {
          // unique violation — duplicate; nothing to do
          return null
        }
      }
      const current = await tx.order.findUnique({ where: { id } })
      if (!current) throw NotFound('order not found')
      if (current.status === 'CONFIRMED') return null
      if (!canTransition(current.status, 'CONFIRMED')) {
        throw Conflict(`cannot transition order from ${current.status} to CONFIRMED`)
      }
      const updated = await tx.order.update({
        where: { id },
        data: { status: 'CONFIRMED' },
        include: { items: true },
      })
      await enqueueOutbox(
        tx,
        {
          type: 'order.confirmed',
          payload: {
            orderId: updated.id,
            restaurantId: updated.restaurantId,
            customerId: updated.customerId,
          },
        },
        requestId,
      )
      return updated
    })
  },

  /**
   * Phase 9 — saga compensation path. Same idempotent shape as confirmAndAnnounce:
   * record inbound eventId in the same tx as the status transition.
   */
  async cancelFromPaymentFailure(id: number, inboundEventId?: string) {
    return prisma.$transaction(async (tx) => {
      if (inboundEventId) {
        try {
          await tx.processedEvent.create({
            data: { eventId: inboundEventId, type: 'payment.failed' },
          })
        } catch {
          return null
        }
      }
      const current = await tx.order.findUnique({ where: { id } })
      if (!current) throw NotFound('order not found')
      if (current.status === 'CANCELLED') return null
      if (!canTransition(current.status, 'CANCELLED')) {
        throw Conflict(`cannot transition order from ${current.status} to CANCELLED`)
      }
      return tx.order.update({
        where: { id },
        data: { status: 'CANCELLED' },
        include: { items: true },
      })
    })
  },
}
