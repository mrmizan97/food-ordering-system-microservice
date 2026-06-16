import { EXCHANGE, type OutboundEvent } from './contracts'
import { getChannel, isConnected as isChannelOpen } from './connection'
import { log } from '../observability/logger'

export function isConnected(): boolean {
  return isChannelOpen()
}

export function publishOutboxMessage(
  event: OutboundEvent,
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
    messageId: eventId,
    headers: Object.keys(headers).length > 0 ? headers : undefined,
  })
  if (!ok) throw new Error('broker channel backpressure — try again')
  log().debug({ event: event.type, eventId }, 'outbox publish')
}
