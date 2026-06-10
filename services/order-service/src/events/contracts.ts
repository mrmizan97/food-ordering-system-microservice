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

// Order-service doesn't consume these yet (that's Phase 4 — the saga). Declared here
// so payment-service can use the same routing key strings.
export type PaymentSucceeded = {
  type: 'payment.succeeded'
  payload: { paymentId: number; orderId: number; amountCents: number }
}

export type PaymentFailed = {
  type: 'payment.failed'
  payload: { paymentId: number; orderId: number; amountCents: number; reason: string }
}

export type DomainEvent = OrderCreated | PaymentSucceeded | PaymentFailed
