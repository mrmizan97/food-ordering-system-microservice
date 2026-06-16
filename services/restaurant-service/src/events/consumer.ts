// Block G — RabbitMQ consumer. Identical shape to the consumer.ts in the other
// services (notification, payment, order); duplicated until packages/shared lands.
import type { ConsumeMessage } from 'amqplib'
import { EXCHANGE, type DomainEvent } from './contracts'
import { getChannel } from './connection'
import { als, log } from '../observability/logger'
import { eventProcessingDuration } from '../observability/metrics'

export interface ConsumeContext {
  /** Stable event identity from the publisher's outbox (AMQP messageId);
   *  used by the handler to dedup against ProcessedEvent. */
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
