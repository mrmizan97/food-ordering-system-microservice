// the order lifecycle from docs/ARCHITECTURE.md §6 — encoded as an explicit transition
// table so the rules live in ONE place instead of being smeared across controllers.
//
//   PENDING ──> AWAITING_PAYMENT ──> CONFIRMED ──> PREPARING ──> OUT_FOR_DELIVERY ──> DELIVERED
//                       │
//                       └──> CANCELLED                                  (also from PENDING)
//
// Any other move is illegal and rejected with 400.
import type { OrderStatus } from '@prisma/client'

const transitions: Record<OrderStatus, ReadonlyArray<OrderStatus>> = {
  PENDING: ['AWAITING_PAYMENT', 'CANCELLED'],
  AWAITING_PAYMENT: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['OUT_FOR_DELIVERY', 'CANCELLED'],
  OUT_FOR_DELIVERY: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
}

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return transitions[from].includes(to)
}
