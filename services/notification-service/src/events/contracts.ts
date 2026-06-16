// Phase 3 — event contracts the notification-service listens for. Same shape duplicated
// here as in order/payment; see comments in those services for the rationale.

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

// Phase 4 — emitted by order-service after the saga moves the order to CONFIRMED.
// We turn it into a Notification row so the restaurant gets a "start cooking" message.
// Block I — order-service now also includes customerId so the resulting row is
// scoped to the right customer in the read API.
export interface OrderConfirmed {
  type: 'order.confirmed'
  payload: { orderId: number; restaurantId: number; customerId: number }
}

export type DomainEvent = OrderCreated | PaymentSucceeded | PaymentFailed | OrderConfirmed
