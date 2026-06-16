// Inbound event handlers. order.confirmed → assign a driver. order.rated →
// update the driver's running rating (only if the rating row had a driverId).
import { prisma } from '../config/db'
import type { ConsumeContext } from './consumer'
import type { InboundEvent } from './contracts'
import { assignmentsService } from '../services/assignments.service'
import { log } from '../observability/logger'

export const handleEvent = async (event: InboundEvent, ctx: ConsumeContext): Promise<void> => {
  if (event.type === 'order.confirmed') {
    await onOrderConfirmed(event, ctx)
    return
  }
  if (event.type === 'order.rated') {
    await onOrderRated(event, ctx)
    return
  }
}

async function onOrderConfirmed(
  event: Extract<InboundEvent, { type: 'order.confirmed' }>,
  ctx: ConsumeContext,
): Promise<void> {
  // Dedup at the event boundary in addition to the assignmentsService's
  // own duplicate check — saves an HTTP call to restaurant-service when
  // a redelivery arrives.
  if (ctx.eventId) {
    try {
      await prisma.processedEvent.create({
        data: { eventId: ctx.eventId, type: 'order.confirmed' },
      })
    } catch {
      return
    }
  }
  const { orderId, restaurantId } = event.payload
  const result = await assignmentsService.assignForOrder(orderId, restaurantId, ctx)
  log().info({ orderId, result: result.status }, 'order.confirmed processed')
}

async function onOrderRated(
  event: Extract<InboundEvent, { type: 'order.rated' }>,
  ctx: ConsumeContext,
): Promise<void> {
  const { driverId, driverRating } = event.payload
  if (driverId === null || driverRating === null) return

  await prisma.$transaction(async (tx) => {
    if (ctx.eventId) {
      try {
        await tx.processedEvent.create({
          data: { eventId: ctx.eventId, type: 'order.rated' },
        })
      } catch {
        return
      }
    }
    const driver = await tx.driver.findUnique({
      where: { id: driverId },
      select: { ratingSum: true, ratingCount: true },
    })
    if (!driver) {
      log().warn({ driverId, eventId: ctx.eventId }, 'order.rated for unknown driver — skipping')
      return
    }
    const nextSum = driver.ratingSum + driverRating
    const nextCount = driver.ratingCount + 1
    await tx.driver.update({
      where: { id: driverId },
      data: { ratingSum: nextSum, ratingCount: nextCount, rating: nextSum / nextCount },
    })
  })
}
