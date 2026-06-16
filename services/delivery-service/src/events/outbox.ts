import { randomUUID } from 'crypto'
import type { Prisma } from '@prisma/client'
import type { OutboundEvent } from './contracts'

export async function enqueueOutbox(
  tx: Prisma.TransactionClient,
  event: OutboundEvent,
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
