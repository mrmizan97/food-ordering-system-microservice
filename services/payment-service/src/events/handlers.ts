// Phase 3 — payment-service's reaction to events. Phase 9 — outbox + idempotency.
//
// When an order is created we:
//   1. record a Payment row in PENDING state
//   2. pretend to charge a fake card (80% succeed, 20% fail — `Math.random()`)
//   3. flip the row to SUCCEEDED or FAILED **and** enqueue the corresponding
//      payment.succeeded|failed event into the outbox table — all in one DB tx
//      WITH a ProcessedEvent row so the same order.created cannot charge twice.
//      A separate relay process drains the outbox to RabbitMQ.
//
// Idempotency layer: we insert ProcessedEvent(eventId) inside the same transaction
// as the Payment write. A duplicate redelivery of order.created hits the PK and
// we bail without charging again.
//
// This whole flow is intentionally synchronous-looking: in real life step 2 would be a
// network call to a payment gateway, but the shape stays the same.
import { prisma } from '../config/db'
import type { DomainEvent } from './contracts'
import type { ConsumeContext } from './consumer'
import { enqueueOutbox } from './outbox'

const FAILURE_RATE = 0.2 // 20% fake failures so the saga (Phase 4) has something to do

interface HandlerDeps {
  /** Injected RNG so tests can force success or failure. Defaults to Math.random. */
  random?: () => number
}

export const makeOrderCreatedHandler =
  (deps: HandlerDeps = {}) =>
  async (event: DomainEvent, ctx: ConsumeContext = {}): Promise<void> => {
    if (event.type !== 'order.created') return

    const { orderId, totalCents } = event.payload
    const random = deps.random ?? Math.random

    await prisma.$transaction(async (tx) => {
      // Phase 9 — record the inbound eventId first; duplicate hits the PK and we bail.
      if (ctx.eventId) {
        try {
          await tx.processedEvent.create({
            data: { eventId: ctx.eventId, type: 'order.created' },
          })
        } catch {
          // duplicate — already charged this order.created at least once
          return
        }
      }

      const payment = await tx.payment.create({
        data: { orderId, amountCents: totalCents, provider: 'fake' },
      })

      if (random() < FAILURE_RATE) {
        await tx.payment.update({
          where: { id: payment.id },
          data: { status: 'FAILED' },
        })
        await enqueueOutbox(
          tx,
          {
            type: 'payment.failed',
            payload: {
              paymentId: payment.id,
              orderId,
              amountCents: totalCents,
              reason: 'fake-provider declined',
            },
          },
          ctx.requestId,
        )
      } else {
        await tx.payment.update({
          where: { id: payment.id },
          data: { status: 'SUCCEEDED' },
        })
        await enqueueOutbox(
          tx,
          {
            type: 'payment.succeeded',
            payload: { paymentId: payment.id, orderId, amountCents: totalCents },
          },
          ctx.requestId,
        )
      }
    })
  }
