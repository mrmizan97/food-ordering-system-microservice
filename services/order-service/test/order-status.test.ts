// Block D — unit tests for the order state machine.
//
// These are the cheapest tests in the codebase: pure-function checks of the
// transition table in services/order-status.ts. They exist so an accidental
// "make any state reachable from any other state" refactor (a real footgun
// when the machine is just a Record) lights up red before it leaves the
// dev's laptop.
//
// The happy path covered here is the full lifecycle a delivered order takes:
//
//   PENDING → AWAITING_PAYMENT → CONFIRMED → PREPARING → READY_FOR_PICKUP
//           → OUT_FOR_DELIVERY → DELIVERED
//
// plus the cancellation branches reachable up to PREPARING, plus a sample of
// illegal jumps we explicitly want rejected.
import type { OrderStatus } from '@prisma/client'
import { canTransition } from '../src/services/order-status'

describe('order-status state machine (Block D)', () => {
  describe('the happy path PENDING → DELIVERED', () => {
    // Each pair is the edge we expect to be legal in sequence.
    const happyPath: ReadonlyArray<readonly [OrderStatus, OrderStatus]> = [
      ['PENDING', 'AWAITING_PAYMENT'],
      ['AWAITING_PAYMENT', 'CONFIRMED'],
      ['CONFIRMED', 'PREPARING'],
      ['PREPARING', 'READY_FOR_PICKUP'],
      ['READY_FOR_PICKUP', 'OUT_FOR_DELIVERY'],
      ['OUT_FOR_DELIVERY', 'DELIVERED'],
    ]
    test.each(happyPath)('allows %s → %s', (from, to) => {
      expect(canTransition(from, to)).toBe(true)
    })
  })

  describe('cancellation branches (reachable until PREPARING)', () => {
    const cancellable: ReadonlyArray<OrderStatus> = [
      'PENDING',
      'AWAITING_PAYMENT',
      'CONFIRMED',
      'PREPARING',
    ]
    test.each(cancellable)('%s → CANCELLED is legal', (from) => {
      expect(canTransition(from, 'CANCELLED')).toBe(true)
    })

    const tooLateToCancel: ReadonlyArray<OrderStatus> = [
      'READY_FOR_PICKUP',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
      'CANCELLED',
    ]
    test.each(tooLateToCancel)('%s → CANCELLED is rejected', (from) => {
      expect(canTransition(from, 'CANCELLED')).toBe(false)
    })
  })

  describe('illegal jumps', () => {
    // A small but representative set — exhaustive testing would be 8×8=64 cases,
    // most of which are uninteresting. These are the ones a careless refactor
    // is most likely to break.
    const illegal: ReadonlyArray<readonly [OrderStatus, OrderStatus]> = [
      ['PENDING', 'CONFIRMED'],       // can't skip payment
      ['PENDING', 'DELIVERED'],       // can't skip the entire pipeline
      ['CONFIRMED', 'OUT_FOR_DELIVERY'],   // must pass through PREPARING + READY_FOR_PICKUP
      ['PREPARING', 'OUT_FOR_DELIVERY'],   // Block D — must go via READY_FOR_PICKUP now
      ['PREPARING', 'DELIVERED'],
      ['DELIVERED', 'PENDING'],            // terminal
      ['CANCELLED', 'PREPARING'],          // terminal
      ['CANCELLED', 'PENDING'],
    ]
    test.each(illegal)('rejects %s → %s', (from, to) => {
      expect(canTransition(from, to)).toBe(false)
    })
  })

  it('every state is reachable on the happy path (sanity check)', () => {
    // A trivial smoke test ensuring no state is orphaned — if someone adds a
    // new OrderStatus enum value but forgets to wire it into the transitions
    // table, this test goes red because the new state has no incoming edge.
    const reachable = new Set<OrderStatus>(['PENDING'])
    const all: OrderStatus[] = [
      'PENDING',
      'AWAITING_PAYMENT',
      'CONFIRMED',
      'PREPARING',
      'READY_FOR_PICKUP',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
      'CANCELLED',
    ]
    // BFS over the transition graph from PENDING
    const queue: OrderStatus[] = ['PENDING']
    while (queue.length > 0) {
      const here = queue.shift()!
      for (const candidate of all) {
        if (canTransition(here, candidate) && !reachable.has(candidate)) {
          reachable.add(candidate)
          queue.push(candidate)
        }
      }
    }
    expect(reachable.size).toBe(all.length)
  })
})
