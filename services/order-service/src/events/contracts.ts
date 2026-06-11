// Phase 3 — event contracts that flow over RabbitMQ.
//
// Each event has a `type` (which doubles as the RabbitMQ routing key) and a `payload`.
// We declare every event the order-service either publishes or might one day consume,
// so types stay tight on both sides of the wire.

export const EXCHANGE = 'foodrush.events'

export interface OrderCreated {
  type: 'order.created'
  payload: {
    orderId: number
    customerId: number
    restaurantId: number
    totalCents: number
    /** email or phone — passed through so notification-service can address the message */
    recipient: string
  }
}

// Phase 4 — order-service now consumes both of these to drive the saga.
export type PaymentSucceeded = {
  type: 'payment.succeeded'
  payload: { paymentId: number; orderId: number; amountCents: number }
}

export type PaymentFailed = {
  type: 'payment.failed'
  payload: { paymentId: number; orderId: number; amountCents: number; reason: string }
}

// Phase 4 — published by order-service AFTER the saga moves the order to CONFIRMED.
// The notification-service uses it to tell the restaurant "start cooking" (per §5).
export type OrderConfirmed = {
  type: 'order.confirmed'
  payload: { orderId: number; restaurantId: number }
}

export type DomainEvent = OrderCreated | PaymentSucceeded | PaymentFailed | OrderConfirmed
