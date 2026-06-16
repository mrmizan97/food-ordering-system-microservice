// Assignment business logic.
//
// On order.confirmed: look up the restaurant's lat/lng, rank online drivers
// by Haversine distance to it, offer to the nearest. We don't loop here —
// decline / expiry retries are a follow-up (see ARCHITECTURE §9b.8a Block E).
//
// The assignment + the OutboxEvent (delivery.assigned) are created in one
// transaction so the order-service consumer can't see the event without the
// assignment row landing.
import { prisma } from '../config/db'
import { restaurantServiceClient } from '../clients/restaurant-service.client'
import { haversineKm } from '../utils/haversine'
import { enqueueOutbox } from '../events/outbox'
import { log } from '../observability/logger'

interface AssignContext {
  eventId?: string
  requestId?: string
}

interface AssignResult {
  status: 'assigned' | 'no_drivers' | 'duplicate'
  assignmentId?: number
  driverId?: number
}

export const assignmentsService = {
  async assignForOrder(
    orderId: number,
    restaurantId: number,
    ctx: AssignContext = {},
  ): Promise<AssignResult> {
    // Has this order already been assigned? (saga can resend order.confirmed)
    const existing = await prisma.assignment.findFirst({
      where: { orderId, state: { in: ['OFFERED', 'ACCEPTED', 'PICKED_UP', 'DELIVERED'] } },
    })
    if (existing) {
      return { status: 'duplicate', assignmentId: existing.id, driverId: existing.driverId }
    }

    const restaurant = await restaurantServiceClient.getRestaurant(restaurantId, ctx.requestId)
    const restaurantLoc =
      restaurant && restaurant.lat !== null && restaurant.lng !== null
        ? { lat: restaurant.lat, lng: restaurant.lng }
        : null

    // Skip drivers we've already offered this order to (none yet for OFFERED,
    // but useful when the retry loop lands).
    const blocked = await prisma.assignment.findMany({
      where: { orderId },
      select: { driverId: true },
    })
    const blockedIds = new Set(blocked.map((b) => b.driverId))

    const candidates = await prisma.driver.findMany({
      where: {
        status: 'ONLINE',
        ...(blockedIds.size > 0 ? { id: { notIn: Array.from(blockedIds) } } : {}),
      },
    })
    if (candidates.length === 0) {
      log().warn({ orderId, restaurantId }, 'no online drivers available')
      return { status: 'no_drivers' }
    }

    // Rank by distance when we have both endpoints; otherwise pick the first
    // online driver — better than nothing for an MVP.
    let pickedDriver = candidates[0]
    if (restaurantLoc) {
      let bestKm = Infinity
      for (const d of candidates) {
        if (d.lat === null || d.lng === null) continue
        const km = haversineKm(restaurantLoc, { lat: d.lat, lng: d.lng })
        if (km < bestKm) {
          bestKm = km
          pickedDriver = d
        }
      }
    }

    // One tx: create the assignment, flip the driver to ASSIGNED, enqueue the
    // outbox event. A crash between any two of those is impossible.
    return prisma.$transaction(async (tx) => {
      // Re-check the driver hasn't changed status under us.
      const fresh = await tx.driver.findUnique({ where: { id: pickedDriver.id } })
      if (!fresh || fresh.status !== 'ONLINE') {
        return { status: 'no_drivers' as const }
      }
      const assignment = await tx.assignment.create({
        data: {
          orderId,
          driverId: pickedDriver.id,
          restaurantId,
          restaurantLat: restaurantLoc?.lat ?? null,
          restaurantLng: restaurantLoc?.lng ?? null,
          state: 'OFFERED',
        },
      })
      await tx.driver.update({
        where: { id: pickedDriver.id },
        data: { status: 'ASSIGNED' },
      })
      await enqueueOutbox(
        tx,
        {
          type: 'delivery.assigned',
          payload: {
            assignmentId: assignment.id,
            orderId,
            driverId: pickedDriver.id,
            restaurantId,
          },
        },
        ctx.requestId,
      )
      return { status: 'assigned' as const, assignmentId: assignment.id, driverId: pickedDriver.id }
    })
  },
}
