// the order lifecycle from docs/ARCHITECTURE.md §6 — encoded as an explicit transition
// table so the rules live in ONE place instead of being smeared across controllers.
//
//   PENDING ──> AWAITING_PAYMENT ──> CONFIRMED ──> PREPARING ──> READY_FOR_PICKUP ──> OUT_FOR_DELIVERY ──> DELIVERED
//                       │                                                                  │
//                       └─────────────────────────────────────────────────────────────────┘
//                                                          (CANCELLED is also reachable up to PREPARING — late
//                                                           cancels post-PREPARING are rejected)
//
// Block D — added READY_FOR_PICKUP between PREPARING and OUT_FOR_DELIVERY.
// The restaurant owner advances up to READY_FOR_PICKUP (their food is done);
// the delivery driver (Block E) takes it from there. Drawing the line at the
// kitchen door keeps each role's responsibility narrow.
//
// Any other move is illegal and rejected with 400 (HTTP layer) or 409 (saga
// handler treats illegal-from-event as "already past this point", acks, moves on).
import type { OrderStatus } from '@prisma/client'

const transitions: Record<OrderStatus, ReadonlyArray<OrderStatus>> = {
  PENDING: ['AWAITING_PAYMENT', 'CANCELLED'],
  AWAITING_PAYMENT: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY_FOR_PICKUP', 'CANCELLED'],
  READY_FOR_PICKUP: ['OUT_FOR_DELIVERY'],
  OUT_FOR_DELIVERY: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
}

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return transitions[from].includes(to)
}
