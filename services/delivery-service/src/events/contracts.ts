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

export interface DeliveryUnassigned {
  type: 'delivery.unassigned'
  payload: { orderId: number; reason: string }
}

export type InboundEvent = OrderConfirmed | OrderRated
export type OutboundEvent = DeliveryAssigned | DeliveryUnassigned
export type DomainEvent = InboundEvent | OutboundEvent
