// Event contracts the delivery-service reads + publishes.

export const EXCHANGE = 'foodrush.events'

// Consumed events
export interface OrderConfirmed {
  type: 'order.confirmed'
  payload: { orderId: number; restaurantId: number; customerId: number }
}

export interface OrderRated {
  type: 'order.rated'
  payload: {
    orderId: number
    restaurantId: number
    driverId: number | null
    restaurantRating: number
    driverRating: number | null
  }
}

// Published events
export interface DeliveryAssigned {
  type: 'delivery.assigned'
  payload: {
    assignmentId: number
    orderId: number
    driverId: number
    restaurantId: number
  }
}

export interface DeliveryPickedUp {
  type: 'delivery.picked_up'
  payload: { assignmentId: number; orderId: number; driverId: number }
}

export interface DeliveryDelivered {
  type: 'delivery.delivered'
  payload: { assignmentId: number; orderId: number; driverId: number }
}

// Fired when every candidate driver for an order has declined and we've hit
// the cascade cap. The order-service consumer treats this as "no driver
// available" and cancels the order via the compensation path.
export interface DeliveryUnassigned {
  type: 'delivery.unassigned'
  payload: { orderId: number; reason: string }
}

export type InboundEvent = OrderConfirmed | OrderRated
export type OutboundEvent =
  | DeliveryAssigned
  | DeliveryPickedUp
  | DeliveryDelivered
  | DeliveryUnassigned
export type DomainEvent = InboundEvent | OutboundEvent
