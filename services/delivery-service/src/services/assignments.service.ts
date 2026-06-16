// Assignment business logic.
//
// On order.confirmed: look up the restaurant's lat/lng, rank online drivers
// by Haversine distance to it, offer to the nearest. On decline, the same
// helper is invoked to try the next nearest driver — see `decline` below for
// the 3-try cascade cap.
//
// The assignment + the OutboxEvent (delivery.assigned) are created in one
// transaction so the order-service consumer can't see the event without the
// assignment row landing.
import { prisma } from '../config/db'
import { restaurantServiceClient } from '../clients/restaurant-service.client'
import { haversineKm } from '../utils/haversine'
import { enqueueOutbox } from '../events/outbox'
import { log } from '../observability/logger'
import { Conflict, Forbidden, NotFound } from '../utils/http-error'

// Cap on how many drivers we offer to before giving up and emitting
// delivery.unassigned. Three is the industry-typical retry count — beyond
// that the order has been declined enough that the customer should be told.
const CASCADE_MAX_TRIES = 3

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

  // Helper used by both the GET endpoint and the lifecycle actions. Validates
  // ownership: the assignment must belong to the calling driver (looked up by
  // userId not driverId because the caller identity is x-user-id).
  async getOwnedAssignment(userId: number, assignmentId: number) {
    const assignment = await prisma.assignment.findUnique({
      where: { id: assignmentId },
      include: { driver: true },
    })
    if (!assignment) throw NotFound('assignment not found')
    if (assignment.driver.userId !== userId) {
      throw Forbidden('not your assignment')
    }
    return assignment
  },

  async accept(userId: number, assignmentId: number) {
    return prisma.$transaction(async (tx) => {
      const a = await tx.assignment.findUnique({
        where: { id: assignmentId },
        include: { driver: true },
      })
      if (!a) throw NotFound('assignment not found')
      if (a.driver.userId !== userId) throw Forbidden('not your assignment')
      if (a.state !== 'OFFERED') throw Conflict(`cannot accept from state ${a.state}`)

      await tx.assignment.update({
        where: { id: assignmentId },
        data: { state: 'ACCEPTED', respondedAt: new Date() },
      })
      await tx.driver.update({
        where: { id: a.driverId },
        data: { status: 'PICKING_UP' },
      })
      return tx.assignment.findUnique({ where: { id: assignmentId }, include: { driver: true } })
    })
  },

  async decline(userId: number, assignmentId: number, ctx: { requestId?: string } = {}) {
    // First write: mark the assignment DECLINED and free the driver. Done in
    // its own tx so the cascade retry runs against a consistent state.
    const declined = await prisma.$transaction(async (tx) => {
      const a = await tx.assignment.findUnique({
        where: { id: assignmentId },
        include: { driver: true },
      })
      if (!a) throw NotFound('assignment not found')
      if (a.driver.userId !== userId) throw Forbidden('not your assignment')
      if (a.state !== 'OFFERED') throw Conflict(`cannot decline from state ${a.state}`)

      await tx.assignment.update({
        where: { id: assignmentId },
        data: { state: 'DECLINED', respondedAt: new Date() },
      })
      // Driver goes back to ONLINE so the cascade can offer to them again on
      // a future order (just not THIS order — assignForOrder's blockedIds
      // filter skips drivers with any prior assignment row for this orderId).
      await tx.driver.update({
        where: { id: a.driverId },
        data: { status: 'ONLINE' },
      })
      return a
    })

    // Count how many times we've offered this order to a driver. Decline + Expired
    // both count; OFFERED still counts because we wrote the row before this point.
    const tries = await prisma.assignment.count({
      where: { orderId: declined.orderId },
    })

    if (tries >= CASCADE_MAX_TRIES) {
      // Hit the cap — emit delivery.unassigned so order-service can compensate.
      await prisma.$transaction(async (tx) => {
        await enqueueOutbox(
          tx,
          {
            type: 'delivery.unassigned',
            payload: { orderId: declined.orderId, reason: 'all drivers declined' },
          },
          ctx.requestId,
        )
      })
      return { cascade: 'capped' as const, tries }
    }

    // Try the next nearest driver — assignForOrder already excludes blocked
    // drivers via the same orderId-blocked-ids query.
    const next = await this.assignForOrder(declined.orderId, declined.restaurantId, ctx)
    if (next.status === 'no_drivers') {
      // No remaining online drivers — emit delivery.unassigned now rather than
      // leaving the order in limbo waiting for someone to come online.
      await prisma.$transaction(async (tx) => {
        await enqueueOutbox(
          tx,
          {
            type: 'delivery.unassigned',
            payload: { orderId: declined.orderId, reason: 'no online drivers' },
          },
          ctx.requestId,
        )
      })
      return { cascade: 'no_drivers' as const, tries }
    }
    return { cascade: 'reassigned' as const, tries, newAssignmentId: next.assignmentId, newDriverId: next.driverId }
  },

  async markPickedUp(userId: number, assignmentId: number, ctx: { requestId?: string } = {}) {
    return prisma.$transaction(async (tx) => {
      const a = await tx.assignment.findUnique({
        where: { id: assignmentId },
        include: { driver: true },
      })
      if (!a) throw NotFound('assignment not found')
      if (a.driver.userId !== userId) throw Forbidden('not your assignment')
      if (a.state !== 'ACCEPTED') throw Conflict(`cannot mark picked up from state ${a.state}`)

      const updated = await tx.assignment.update({
        where: { id: assignmentId },
        data: { state: 'PICKED_UP', pickedUpAt: new Date() },
        include: { driver: true },
      })
      await tx.driver.update({
        where: { id: a.driverId },
        data: { status: 'DELIVERING' },
      })
      await enqueueOutbox(
        tx,
        {
          type: 'delivery.picked_up',
          payload: { assignmentId: a.id, orderId: a.orderId, driverId: a.driverId },
        },
        ctx.requestId,
      )
      return updated
    })
  },

  async markDelivered(userId: number, assignmentId: number, ctx: { requestId?: string } = {}) {
    return prisma.$transaction(async (tx) => {
      const a = await tx.assignment.findUnique({
        where: { id: assignmentId },
        include: { driver: true },
      })
      if (!a) throw NotFound('assignment not found')
      if (a.driver.userId !== userId) throw Forbidden('not your assignment')
      if (a.state !== 'PICKED_UP') throw Conflict(`cannot mark delivered from state ${a.state}`)

      const updated = await tx.assignment.update({
        where: { id: assignmentId },
        data: { state: 'DELIVERED', deliveredAt: new Date() },
        include: { driver: true },
      })
      // Driver back to ONLINE — free to take the next offer.
      await tx.driver.update({
        where: { id: a.driverId },
        data: { status: 'ONLINE' },
      })
      await enqueueOutbox(
        tx,
        {
          type: 'delivery.delivered',
          payload: { assignmentId: a.id, orderId: a.orderId, driverId: a.driverId },
        },
        ctx.requestId,
      )
      return updated
    })
  },
}
