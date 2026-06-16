// Phase 3 — RabbitMQ consumer.
//
// Each service has its OWN queue, bound to the shared exchange for the routing keys it
// cares about. Separate queues mean payment-service and notification-service each get
// their own copy of "order.created" (vs. competing for the same message). That's the
// difference between pub/sub and a work queue.
//
// Message lifecycle:
//   1. message arrives → parse JSON → dispatch to the registered handler
//   2. handler returns → ack the message (RabbitMQ deletes it)
//   3. handler throws → nack WITHOUT requeue → message is dropped (a real production
//      setup would route to a dead-letter queue here; that's Phase 4 territory)
import type { ConsumeMessage } from 'amqplib'
import { EXCHANGE, type DomainEvent } from './contracts'
import { getChannel } from './connection'
import { als, log } from '../observability/logger'
import { eventProcessingDuration } from '../observability/metrics'

export interface ConsumeContext {
  /** Phase 9 — stable event identity from the publisher's outbox (AMQP messageId). */
  eventId?: string
  requestId?: string
}

export type EventHandler = (event: DomainEvent, ctx: ConsumeContext) => Promise<void>

interface StartOptions {
  /** Queue name unique to this service, e.g. "payment-service.events" */
  queue: string
  /** Which routing keys (= event types) this service wants to receive */
  routingKeys: Array<DomainEvent['type']>
  /** Called for each message — should throw on failure */
  handler: EventHandler
}

/**
 * Start consuming events for this service.
 *
 * The queue is declared durable so it survives broker restart. We bind it to every
 * routing key the service cares about. `prefetch(1)` keeps things sequential — we only
 * pull a new message once the current one is acked, which makes handler logic simpler
 * to reason about.
 */
export async function startConsumer(opts: StartOptions): Promise<void> {
  const channel = getChannel()

  await channel.assertQueue(opts.queue, { durable: true })
  for (const key of opts.routingKeys) {
    await channel.bindQueue(opts.queue, EXCHANGE, key)
  }
  await channel.prefetch(1)

  await channel.consume(opts.queue, async (msg: ConsumeMessage | null) => {
    if (!msg) return // consumer was cancelled

    const type = msg.fields.routingKey as DomainEvent['type']
    const requestId = readRequestId(msg)
    const eventId = msg.properties.messageId || undefined
    const start = Date.now()
    const endTimer = eventProcessingDuration.startTimer({ event: type })
    await als.run({ requestId }, async () => {
      try {
        const payload = JSON.parse(msg.content.toString())
        log().info({ event: type, eventId }, 'consume')
        await opts.handler({ type, payload } as DomainEvent, { eventId, requestId })
        log().info({ event: type, durationMs: Date.now() - start }, 'handled')
        endTimer({ outcome: 'success' })
        channel.ack(msg)
      } catch (err) {
        log().error({ event: type, err: (err as Error).message }, 'handler failed')
        endTimer({ outcome: 'failure' })
        // No requeue — a poison message would otherwise loop forever. Phase 4 will add a
        // dead-letter queue so dropped messages are observable instead of vanishing.
        channel.nack(msg, false, false)
      }
    })
  })

  log().info({ queue: opts.queue, routingKeys: opts.routingKeys }, 'consuming')
}

function readRequestId(msg: ConsumeMessage): string | undefined {
  const raw = msg.properties.headers?.['x-request-id']
  if (typeof raw === 'string' && raw.length > 0) return raw
  if (Buffer.isBuffer(raw)) return raw.toString()
  return undefined
}
