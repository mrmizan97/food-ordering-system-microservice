// Phase 4 — RabbitMQ consumer for the order-service.
//
// Same shape as the payment-service consumer. We have our OWN queue per service so
// every consumer gets its own copy of each event (that's the point of a topic exchange
// + per-service queue: pub/sub fanout, not work-queue stealing).
//
// On message: parse JSON → call handler → ack. If the handler throws, nack-no-requeue
// (drops the message — Phase 5+ adds a dead-letter queue so dropped messages stay
// observable instead of vanishing).
import type { ConsumeMessage } from 'amqplib'
import { EXCHANGE, type DomainEvent } from './contracts'
import { getChannel } from './connection'
import { als, log } from '../observability/logger'
import { eventProcessingDuration } from '../observability/metrics'

export interface ConsumeContext {
  /** Phase 9 — stable event identity carried by the publisher's outbox relay
   *  (AMQP messageId). Consumers dedup on this. May be undefined for events
   *  published by a service that pre-dates the outbox upgrade. */
  eventId?: string
  requestId?: string
}

export type EventHandler = (event: DomainEvent, ctx: ConsumeContext) => Promise<void>

interface StartOptions {
  queue: string
  routingKeys: Array<DomainEvent['type']>
  handler: EventHandler
}

export async function startConsumer(opts: StartOptions): Promise<void> {
  const channel = getChannel()

  await channel.assertQueue(opts.queue, { durable: true })
  for (const key of opts.routingKeys) {
    await channel.bindQueue(opts.queue, EXCHANGE, key)
  }
  await channel.prefetch(1)

  await channel.consume(opts.queue, async (msg: ConsumeMessage | null) => {
    if (!msg) return

    const type = msg.fields.routingKey as DomainEvent['type']
    const requestId = readRequestId(msg)
    const eventId = msg.properties.messageId || undefined
    const start = Date.now()
    // record handler duration on EVERY outcome — without this, a saga that
    // silently fails would be invisible to the RED dashboard.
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
