// Phase 3 — RabbitMQ consumer. Same shape as the payment-service version.
//
// Each event becomes one Notification row. Ack on success, drop on failure (no DLQ yet).
import type { ConsumeMessage } from 'amqplib'
import { EXCHANGE, type DomainEvent } from './contracts'
import { getChannel } from './connection'

export interface ConsumeContext {
  /** Phase 9 — stable event identity from the publisher's outbox (AMQP messageId). */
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
    const tag = requestId ? `[${requestId}]` : '[events]'
    const start = Date.now()
    try {
      const payload = JSON.parse(msg.content.toString())
      console.log(`${tag} consume ${type} (${eventId ?? 'no-id'})`)
      await opts.handler({ type, payload } as DomainEvent, { eventId, requestId })
      console.log(`${tag} handled ${type} (${Date.now() - start}ms)`)
      channel.ack(msg)
    } catch (err) {
      console.error(`${tag} handler failed for ${type}:`, (err as Error).message)
      channel.nack(msg, false, false)
    }
  })

  console.log(`[events] consuming from ${opts.queue} (keys: ${opts.routingKeys.join(', ')})`)
}

function readRequestId(msg: ConsumeMessage): string | undefined {
  const raw = msg.properties.headers?.['x-request-id']
  if (typeof raw === 'string' && raw.length > 0) return raw
  if (Buffer.isBuffer(raw)) return raw.toString()
  return undefined
}
