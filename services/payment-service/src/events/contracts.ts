// Phase 3 — event contracts. Duplicated per service intentionally: each service
// owns its view of the events it cares about. If a contract changes, the resulting
// drift is a useful signal that two services disagree about the shape of a message.
// (A shared package is the natural Phase 5+ refactor.)

export const EXCHANGE = 'foodrush.events'

export interface OrderCreated {
  type: 'order.created'
  payload: {
    orderId: number
    customerId: number
    restaurantId: number
    totalCents: number
    recipient: string
  }
}

export interface PaymentSucceeded {
  type: 'payment.succeeded'
  payload: { paymentId: number; orderId: number; amountCents: number }
}

export interface PaymentFailed {
  type: 'payment.failed'
  payload: { paymentId: number; orderId: number; amountCents: number; reason: string }
}

export type DomainEvent = OrderCreated | PaymentSucceeded | PaymentFailed
