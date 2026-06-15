// Phase 9 — transactional outbox.
//
// The problem with Phase 3's `publish()`: it fires AFTER `prisma.order.create()`
// commits, over the network, with no shared transaction. Two failure modes:
//
//   1. process crashes between commit and publish → event lost forever
//   2. broker is down → event lost forever (publisher.ts logs + moves on)
//
// The fix: in the same DB transaction that writes the Order, also INSERT a row
// into OutboxEvent. A background relay (see `relay.ts`) polls for unsent rows
// and publishes them to RabbitMQ, marking `sentAt` on success. The DB is now
// the single source of truth for "did this event happen" — broker availability
// no longer affects correctness, only latency.
//
// Each event carries a stable `eventId` (UUID) so consumers can dedup on it
// via their own ProcessedEvent table. That makes the at-least-once delivery
// the outbox guarantees safe in practice (= effectively exactly-once).
import { randomUUID } from 'crypto'
import type { Prisma } from '@prisma/client'
import type { DomainEvent } from './contracts'

/**
 * Enqueue an event for publication. MUST be called inside the same
 * Prisma transaction (`tx`) as the business write — otherwise we are back
 * to the Phase 3 race.
 *
 * Returns the generated eventId so callers can log / trace it.
 */
export async function enqueueOutbox(
  tx: Prisma.TransactionClient,
  event: DomainEvent,
  requestId?: string,
): Promise<string> {
  const eventId = randomUUID()
  await tx.outboxEvent.create({
    data: {
      eventId,
      type: event.type,
      payload: event.payload as unknown as Prisma.InputJsonValue,
      requestId,
    },
  })
  return eventId
}
