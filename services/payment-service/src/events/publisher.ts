// Phase 3 — publish a domain event. Same shape as the order-service version.
import { EXCHANGE, type DomainEvent } from './contracts'
import { getChannel, isConnected } from './connection'

/**
 * Publish one event. Non-throwing: if RabbitMQ is down we log + drop the event.
 * Payment-service uses this to emit payment.succeeded / payment.failed after the
 * Payment row is written.
 */
export function publish(event: DomainEvent): void {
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
    })
  } catch (err) {
    console.warn(`[events] publish failed for ${event.type}:`, (err as Error).message)
  }
}
