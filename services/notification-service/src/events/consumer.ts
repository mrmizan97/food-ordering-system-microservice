// Phase 3 — RabbitMQ consumer. Same shape as the payment-service version.
//
// Each event becomes one Notification row. Ack on success, drop on failure (no DLQ yet).
import type { ConsumeMessage } from 'amqplib'
import { EXCHANGE, type DomainEvent } from './contracts'
import { getChannel } from './connection'

export type EventHandler = (event: DomainEvent) => Promise<void>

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

    try {
      const type = msg.fields.routingKey as DomainEvent['type']
      const payload = JSON.parse(msg.content.toString())
      await opts.handler({ type, payload } as DomainEvent)
      channel.ack(msg)
    } catch (err) {
      console.error(`[events] handler failed for ${msg.fields.routingKey}:`, (err as Error).message)
      channel.nack(msg, false, false)
    }
  })

  console.log(`[events] consuming from ${opts.queue} (keys: ${opts.routingKeys.join(', ')})`)
}
