// Phase 3 — notification-service's reaction to events.
//
// Each event becomes one Notification row with:
//   - type      = the event name (so we can group / count by kind)
//   - recipient = where the message would actually go (email/phone)
//   - payload   = the full event payload, so the UI / a future "send-real-email" worker
//                 has everything it needs without re-querying other services
//
// We leave `sentAt` null — that's the "intent recorded, send not yet attempted" state.
// A real worker (or a stubbed log-only sender) would flip sentAt later.
import type { Prisma } from '@prisma/client'
import { prisma } from '../config/db'
import type { DomainEvent } from './contracts'
import type { ConsumeContext } from './consumer'

/**
 * For order.created we have a real recipient (the customer's email passed through from
 * the order-service). For payment.succeeded / failed we don't — the event carries IDs
 * only. We store the recipient as `order:<orderId>` so the row is still meaningful and
 * a future sender can resolve the real recipient by looking up the order.
 *
 * This is a deliberate Phase 3 shortcut. Phase 5+ might let the notification-service
 * look up the customer over HTTP, or the order-service might include the recipient on
 * the payment events too.
 */
function recipientFor(event: DomainEvent): string {
  if (event.type === 'order.created') return event.payload.recipient
  // Phase 4 — order.confirmed targets the RESTAURANT, not the customer (per §5
  // "tell the restaurant to start cooking").
  if (event.type === 'order.confirmed') return `restaurant:${event.payload.restaurantId}`
  // payment.succeeded / payment.failed carry IDs only — use the order as the addressee.
  return `order:${event.payload.orderId}`
}

// Block I — null means "system-scoped, not in any customer's feed". Today only
// order.created + order.confirmed carry the customerId; payment.* events stay
// out of the customer feed (they're internal saga signals, not user messages).
function customerIdFor(event: DomainEvent): number | null {
  if (event.type === 'order.created') return event.payload.customerId
  if (event.type === 'order.confirmed') return event.payload.customerId
  return null
}

export async function handleEvent(
  event: DomainEvent,
  ctx: ConsumeContext = {},
): Promise<void> {
  // Phase 9 — dedup + create one Notification row in ONE tx. A redelivery
  // unique-conflicts on ProcessedEvent and bails, so we never persist a
  // duplicate Notification row.
  await prisma.$transaction(async (tx) => {
    if (ctx.eventId) {
      try {
        await tx.processedEvent.create({
          data: { eventId: ctx.eventId, type: event.type },
        })
      } catch {
        return // duplicate — already recorded a notification for this event
      }
    }
    await tx.notification.create({
      data: {
        type: event.type,
        customerId: customerIdFor(event),
        recipient: recipientFor(event),
        payload: event.payload as Prisma.InputJsonValue,
      },
    })
  })
}
