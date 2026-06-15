// Phase 3 — broker driver. Phase 9 — only the outbox relay calls this.
//
// Before Phase 9, business code called `publish()` directly after the DB write —
// best-effort and lossy. Now the business code calls `enqueueOutbox(tx, event)`
// in the same DB tx; the relay (relay.ts) reads OutboxEvent rows and calls
// `publishOutboxMessage` here to actually hit RabbitMQ.
//
// `persistent: true` + a durable exchange mean a published message survives a
// broker restart. The relay sets `messageId = eventId` so consumers can dedup
// across redeliveries.
import { EXCHANGE, type DomainEvent } from './contracts'
import { getChannel, isConnected as isChannelOpen } from './connection'
import { log } from '../observability/logger'

export function isConnected(): boolean {
  return isChannelOpen()
}

/**
 * Synchronously enqueue a frame for the broker. amqplib returns false if its
 * internal buffer is full — we throw so the relay can mark the row as failed
 * and retry on the next tick. Real network errors surface on the connection
 * (handled at the connection layer); here we only worry about backpressure
 * and "channel not initialised".
 */
export function publishOutboxMessage(
  event: DomainEvent,
  eventId: string,
  requestId?: string,
): void {
  const channel = getChannel()
  const body = Buffer.from(JSON.stringify(event.payload))
  const headers: Record<string, string> = {}
  if (requestId) headers['x-request-id'] = requestId
  const ok = channel.publish(EXCHANGE, event.type, body, {
    persistent: true,
    contentType: 'application/json',
    timestamp: Date.now(),
    messageId: eventId, // consumer dedup key
    headers: Object.keys(headers).length > 0 ? headers : undefined,
  })
  if (!ok) throw new Error('broker channel backpressure — try again')
  log().debug({ event: event.type, eventId }, 'outbox publish')
}
