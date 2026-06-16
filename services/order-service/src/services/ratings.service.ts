// Block G — rating-submission business logic.
//
// One Rating row per order; orderId is UNIQUE so a second insert hits a Prisma
// P2002 and is mapped to 409 by the global error handler. The customer / status
// guards live here so a future admin path (if we ever add one) cannot bypass
// them by skipping the controller.
//
// The publish is OUTBOX-based (same pattern as the saga): the Rating insert and
// the OutboxEvent enqueue happen inside one prisma.$transaction, so a process
// crash mid-write cannot leave the rating recorded without the event eventually
// firing.
import { prisma } from '../config/db'
import type { CreateRatingInput } from '../schemas/ratings.schema'
import { Conflict, Forbidden, NotFound } from '../utils/http-error'
import { enqueueOutbox } from '../events/outbox'

interface RatingContext {
  callerId: number
  requestId?: string
}

export const ratingsService = {
  async create(orderId: number, input: CreateRatingInput, ctx: RatingContext) {
    const order = await prisma.order.findUnique({ where: { id: orderId } })
    if (!order) throw NotFound('order not found')
    if (order.customerId !== ctx.callerId) throw Forbidden('only the order\'s customer can rate it')
    if (order.status !== 'DELIVERED') {
      throw Conflict(`cannot rate an order in status ${order.status}; must be DELIVERED`)
    }

    // one-rating-per-order — check up front to return a clean 409 instead of
    // letting the DB unique-violation bubble up.
    const existing = await prisma.rating.findUnique({ where: { orderId } })
    if (existing) throw Conflict('order already rated')

    return prisma.$transaction(async (tx) => {
      const rating = await tx.rating.create({
        data: {
          orderId,
          customerId: order.customerId,
          restaurantId: order.restaurantId,
          // driverId stays null until delivery-service (block E) updates the
          // order with the assigned driver. The rating row's orderId is enough
          // to backfill later.
          driverId: null,
          restaurantRating: input.restaurantRating,
          driverRating: input.driverRating ?? null,
          comment: input.comment ?? null,
        },
      })
      await enqueueOutbox(
        tx,
        {
          type: 'order.rated',
          payload: {
            orderId: rating.orderId,
            restaurantId: rating.restaurantId,
            driverId: rating.driverId,
            restaurantRating: rating.restaurantRating,
            driverRating: rating.driverRating,
          },
        },
        ctx.requestId,
      )
      return rating
    })
  },

  async getByOrderId(orderId: number) {
    const rating = await prisma.rating.findUnique({ where: { orderId } })
    if (!rating) throw NotFound('rating not found')
    return rating
  },
}
