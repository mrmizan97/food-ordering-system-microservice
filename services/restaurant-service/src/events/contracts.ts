// Block G — event contracts the restaurant-service listens for.
//
// As elsewhere in the repo (see services/payment-service/src/events/contracts.ts),
// event types are duplicated per service rather than imported from a shared
// package — intentional until packages/shared lands. Each service only declares
// the events it actually reads, so a typo on the producer side fails at the
// consumer at runtime, not at compile time.

export const EXCHANGE = 'foodrush.events'

// Block G — emitted by order-service after a customer submits POST /orders/:id/rate.
// We use the restaurantRating value to recompute the denormalised
// Restaurant.rating column (block B reserved the column for exactly this).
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

export type DomainEvent = OrderRated
