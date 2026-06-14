// Phase 3 — publish a domain event to the shared topic exchange.
//
// "Persistent" + "mandatory" + the exchange being durable means a published message
// survives a broker restart AND throws back at us if no queue is listening. Both flags
// matter at a real production level; here they teach us why those flags exist.
import { EXCHANGE, type DomainEvent } from './contracts'
import { getChannel, isConnected } from './connection'

/**
 * Publish one event. The routing key is the event type ("order.created", etc.) so
 * each consumer can bind to exactly the patterns it cares about.
 *
 * Non-throwing by design: if RabbitMQ is down we log and move on. Reason: an order
 * was already persisted by the time we get here — losing the event is a smaller
 * problem than rolling back the order. Phase 4 will introduce an outbox table that
 * makes publish+commit atomic; for now this is fine.
 *
 * `requestId` (optional) rides as an AMQP message header so the same correlation id
 * stamped by the gateway threads through the async hop too — `docker compose logs |
 * grep <id>` should reconstruct the whole saga, not just the sync prefix.
 */
export function publish(event: DomainEvent, requestId?: string): void {
  if (!isConnected()) {
    console.warn(`[events] not connected; dropped ${event.type}`)
    return
  }
  try {
    const channel = getChannel()
    const body = Buffer.from(JSON.stringify(event.payload))
    channel.publish(EXCHANGE, event.type, body, {
      persistent: true,
      contentType: 'application/json',
      timestamp: Date.now(),
      headers: requestId ? { 'x-request-id': requestId } : undefined,
    })
    if (requestId) console.log(`[${requestId}] publish ${event.type}`)
  } catch (err) {
    console.warn(`[events] publish failed for ${event.type}:`, (err as Error).message)
  }
}
