// Phase 3 — broker driver. Phase 9 — only the outbox relay calls this.
//
// Before Phase 9, handlers.ts called `publish()` directly after the DB write —
// best-effort and lossy. Now handlers write to the OutboxEvent table in the
// same DB tx, and relay.ts drains those rows through this driver.
import { EXCHANGE, type DomainEvent } from './contracts'
import { getChannel, isConnected as isChannelOpen } from './connection'
import { log } from '../observability/logger'

export function isConnected(): boolean {
  return isChannelOpen()
}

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
