// Phase 9 — transactional outbox (payment-service).
//
// Same pattern as order-service: write the Payment row AND the OutboxEvent
// in one DB transaction; a separate relay (relay.ts) drains unsent rows to
// RabbitMQ. Replaces Phase 3's best-effort `publish()` call inside the handler.
import { randomUUID } from 'crypto'
import type { Prisma } from '@prisma/client'
import type { DomainEvent } from './contracts'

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
