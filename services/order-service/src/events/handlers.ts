// Phase 4 — the saga handler.
//
// This is the file the architecture's §6 calls "the order-service compensates
// (cancels) when it hears payment.failed". Without it, an order that's been
// awaiting payment would sit forever even after payment-service decided.
//
// Mapping (per ARCHITECTURE.md §5):
//   payment.succeeded  →  order: AWAITING_PAYMENT → CONFIRMED   + publish order.confirmed
//   payment.failed     →  order: AWAITING_PAYMENT → CANCELLED   (the compensation)
//
// We swallow expected business errors so they don't pollute the log:
//   - NotFound:   the order was deleted while waiting — nothing to do
//   - Conflict:   the order is already in a terminal state — idempotency win
// Anything else (DB down, etc.) propagates so the consumer can nack.
import { HttpError } from '../utils/http-error'
import { ordersService } from '../services/orders.service'
import type { DomainEvent } from './contracts'
import { publish } from './publisher'

export async function handlePaymentEvent(event: DomainEvent, requestId?: string): Promise<void> {
  if (event.type === 'payment.succeeded') {
    try {
      const order = await ordersService.updateStatus(event.payload.orderId, 'CONFIRMED')
      // updateStatus returns the (possibly already-confirmed) order. Only publish
      // order.confirmed if WE actually moved it — i.e. avoid re-announcing on a
      // duplicate redelivery from RabbitMQ.
      if (order && order.status === 'CONFIRMED') {
        publish(
          {
            type: 'order.confirmed',
            payload: { orderId: order.id, restaurantId: order.restaurantId },
          },
          requestId,
        )
      }
    } catch (err) {
      swallowBusinessOrRethrow(err, 'payment.succeeded')
    }
    return
  }

  if (event.type === 'payment.failed') {
    try {
      await ordersService.updateStatus(event.payload.orderId, 'CANCELLED')
    } catch (err) {
      swallowBusinessOrRethrow(err, 'payment.failed')
    }
    return
  }

  // any other event type — we didn't bind to it; ignore defensively.
}

function swallowBusinessOrRethrow(err: unknown, type: string): void {
  if (err instanceof HttpError) {
    // 404 (order vanished) or 409 (illegal transition / already terminal) — log + move on
    console.warn(`[saga] ${type}: ${err.message} (status=${err.status}) — acking anyway`)
    return
  }
  throw err
}
