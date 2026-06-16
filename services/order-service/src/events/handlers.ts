// Phase 4 — the saga handler. Phase 9 — now writes through the outbox.
//
// This is the file the architecture's §6 calls "the order-service compensates
// (cancels) when it hears payment.failed". Without it, an order that's been
// awaiting payment would sit forever even after payment-service decided.
//
// Mapping (per ARCHITECTURE.md §5):
//   payment.succeeded  →  order: AWAITING_PAYMENT → CONFIRMED   + enqueue order.confirmed
//   payment.failed     →  order: AWAITING_PAYMENT → CANCELLED   (the compensation)
//
// Phase 9 change: `confirmAndAnnounce` does the status flip + outbox enqueue in
// ONE Prisma transaction, so the announce can no longer be lost between commit
// and publish. A duplicate redelivery sees `status === CONFIRMED` and exits
// without a second outbox row (returns `null`).
//
// We swallow expected business errors so they don't pollute the log:
//   - NotFound:   the order was deleted while waiting — nothing to do
//   - Conflict:   the order is already in a terminal state — idempotency win
// Anything else (DB down, etc.) propagates so the consumer can nack.
import { HttpError } from '../utils/http-error'
import { ordersService } from '../services/orders.service'
import type { DomainEvent } from './contracts'
import type { ConsumeContext } from './consumer'
import { log } from '../observability/logger'

export async function handlePaymentEvent(
  event: DomainEvent,
  ctx: ConsumeContext = {},
): Promise<void> {
  if (event.type === 'payment.succeeded') {
    try {
      // Phase 9 — single tx: dedup ledger + status → CONFIRMED + outbox enqueue.
      // Returns null if the order was already CONFIRMED OR the eventId is a duplicate.
      await ordersService.confirmAndAnnounce(event.payload.orderId, ctx.eventId, ctx.requestId)
    } catch (err) {
      swallowBusinessOrRethrow(err, 'payment.succeeded')
    }
    return
  }

  if (event.type === 'payment.failed') {
    try {
      // Phase 9 — single tx: dedup ledger + status → CANCELLED (no outbox; nothing
      // downstream needs to react that wasn't already told by the original payment.failed).
      await ordersService.cancelFromPaymentFailure(event.payload.orderId, ctx.eventId)
    } catch (err) {
      swallowBusinessOrRethrow(err, 'payment.failed')
    }
    return
  }

  // any other event type — we didn't bind to it; ignore defensively.
}

// Block E — saga consumer for delivery.* events.
//   delivery.picked_up  → READY_FOR_PICKUP → OUT_FOR_DELIVERY
//   delivery.delivered  → OUT_FOR_DELIVERY → DELIVERED
//   delivery.unassigned → any non-terminal → CANCELLED (cascade exhausted)
export async function handleDeliveryEvent(
  event: DomainEvent,
  ctx: ConsumeContext = {},
): Promise<void> {
  if (event.type === 'delivery.picked_up') {
    try {
      await ordersService.advanceFromDeliveryEvent(
        event.payload.orderId,
        'OUT_FOR_DELIVERY',
        'delivery.picked_up',
        ctx.eventId,
      )
    } catch (err) {
      swallowBusinessOrRethrow(err, 'delivery.picked_up')
    }
    return
  }

  if (event.type === 'delivery.delivered') {
    try {
      await ordersService.advanceFromDeliveryEvent(
        event.payload.orderId,
        'DELIVERED',
        'delivery.delivered',
        ctx.eventId,
      )
    } catch (err) {
      swallowBusinessOrRethrow(err, 'delivery.delivered')
    }
    return
  }

  if (event.type === 'delivery.unassigned') {
    try {
      // Reuse the same compensation path payment.failed used — both end at CANCELLED.
      await ordersService.cancelFromPaymentFailure(event.payload.orderId, ctx.eventId)
    } catch (err) {
      swallowBusinessOrRethrow(err, 'delivery.unassigned')
    }
    return
  }
}

function swallowBusinessOrRethrow(err: unknown, type: string): void {
  if (err instanceof HttpError) {
    // 404 (order vanished) or 409 (illegal transition / already terminal) — log + move on
    log().warn({ component: 'saga', event: type, status: err.status, err: err.message }, 'acking after business error')
    return
  }
  throw err
}
