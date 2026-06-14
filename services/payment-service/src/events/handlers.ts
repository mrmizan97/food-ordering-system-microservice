// Phase 3 — payment-service's reaction to events.
//
// When an order is created we:
//   1. record a Payment row in PENDING state
//   2. pretend to charge a fake card (80% succeed, 20% fail — `Math.random()`)
//   3. update the row to SUCCEEDED or FAILED
//   4. publish payment.succeeded or payment.failed so the order-service (Phase 4 saga)
//      and notification-service can react
//
// This whole flow is intentionally synchronous-looking: in real life step 2 would be a
// network call to a payment gateway, but the shape stays the same.
import { prisma } from '../config/db'
import type { DomainEvent } from './contracts'
import { publish } from './publisher'

const FAILURE_RATE = 0.2 // 20% fake failures so the saga (Phase 4) has something to do

interface HandlerDeps {
  /** Injected RNG so tests can force success or failure. Defaults to Math.random. */
  random?: () => number
}

export const makeOrderCreatedHandler =
  (deps: HandlerDeps = {}) =>
  async (event: DomainEvent, requestId?: string): Promise<void> => {
    if (event.type !== 'order.created') return // ignore anything we didn't bind to

    const { orderId, totalCents } = event.payload
    const random = deps.random ?? Math.random

    // step 1: persist intent. A PENDING row exists even if we crash before the "charge".
    const payment = await prisma.payment.create({
      data: { orderId, amountCents: totalCents, provider: 'fake' },
    })

    // step 2 + 3: fake charge → update row + publish result (forwarding the correlation id)
    if (random() < FAILURE_RATE) {
      await prisma.payment.update({
        where: { id: payment.id },
        data: { status: 'FAILED' },
      })
      publish(
        {
          type: 'payment.failed',
          payload: {
            paymentId: payment.id,
            orderId,
            amountCents: totalCents,
            reason: 'fake-provider declined',
          },
        },
        requestId,
      )
    } else {
      await prisma.payment.update({
        where: { id: payment.id },
        data: { status: 'SUCCEEDED' },
      })
      publish(
        {
          type: 'payment.succeeded',
          payload: { paymentId: payment.id, orderId, amountCents: totalCents },
        },
        requestId,
      )
    }
  }
