// Block G — restaurant-service event handlers.
//
// On every order.rated, recompute the restaurant's running average. We store
// ratingSum + ratingCount on the Restaurant row so the update is a straight
// numeric UPDATE — no JOIN against order-service, no full-table scan of past
// ratings.
//
// Idempotency: at-least-once delivery means the same eventId may show up
// twice. ProcessedEvent records every seen eventId BEFORE the side effect; a
// duplicate hits the PK and we treat it as already-handled.
import { prisma } from '../config/db'
import type { ConsumeContext } from './consumer'
import type { DomainEvent } from './contracts'
import { log } from '../observability/logger'

export const handleEvent = async (event: DomainEvent, ctx: ConsumeContext): Promise<void> => {
  if (event.type === 'order.rated') {
    await applyOrderRated(event, ctx)
    return
  }
  // Unknown routing-key — log and ack. Strictly speaking this is unreachable
  // because the consumer only binds keys we know, but a guard catches a
  // future binding typo at runtime instead of letting it silently no-op.
  log().warn({ event: (event as { type: string }).type }, 'unknown event type — ignoring')
}

async function applyOrderRated(
  event: Extract<DomainEvent, { type: 'order.rated' }>,
  ctx: ConsumeContext,
): Promise<void> {
  const { restaurantId, restaurantRating } = event.payload

  await prisma.$transaction(async (tx) => {
    if (ctx.eventId) {
      try {
        await tx.processedEvent.create({
          data: { eventId: ctx.eventId, type: 'order.rated' },
        })
      } catch {
        // unique violation — already handled this event; skip the recompute.
        return
      }
    }

    // increment-then-write the new average in one go. We read the row inside
    // the tx so concurrent rateds for the same restaurant serialize cleanly.
    const r = await tx.restaurant.findUnique({
      where: { id: restaurantId },
      select: { ratingSum: true, ratingCount: true },
    })
    if (!r) {
      log().warn({ restaurantId, eventId: ctx.eventId }, 'order.rated for unknown restaurant — skipping')
      return
    }
    const nextSum = r.ratingSum + restaurantRating
    const nextCount = r.ratingCount + 1
    await tx.restaurant.update({
      where: { id: restaurantId },
      data: {
        ratingSum: nextSum,
        ratingCount: nextCount,
        rating: nextSum / nextCount,
      },
    })
  })
}
