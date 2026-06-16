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
// Block I — also carries customerId so notification-service can scope the resulting
// row to the right customer (the order's customer sees "your order is confirmed").
export type OrderConfirmed = {
  type: 'order.confirmed'
  payload: { orderId: number; restaurantId: number; customerId: number }
}

// Block G — published by order-service after a customer submits POST /orders/:id/rate.
// restaurant-service consumes it to update its denormalised Restaurant.rating column;
// delivery-service (block E) will consume it later to update Driver.rating.
export type OrderRated = {
  type: 'order.rated'
  payload: {
    orderId: number
    restaurantId: number
    driverId: number | null
    restaurantRating: number
    driverRating: number | null
  }
}

// Block E — emitted by delivery-service. order-service consumes them to drive
// the OUT_FOR_DELIVERY and DELIVERED transitions, and to cancel orders the
// cascade gave up on.
export type DeliveryPickedUp = {
  type: 'delivery.picked_up'
  payload: { assignmentId: number; orderId: number; driverId: number }
}

export type DeliveryDelivered = {
  type: 'delivery.delivered'
  payload: { assignmentId: number; orderId: number; driverId: number }
}

export type DeliveryUnassigned = {
  type: 'delivery.unassigned'
  payload: { orderId: number; reason: string }
}

export type DomainEvent =
  | OrderCreated
  | PaymentSucceeded
  | PaymentFailed
  | OrderConfirmed
  | OrderRated
  | DeliveryPickedUp
  | DeliveryDelivered
  | DeliveryUnassigned
