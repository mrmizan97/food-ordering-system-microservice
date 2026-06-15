// Phase 3 — RabbitMQ connection helper. Same shape as the order-service version.
import amqp, { type ChannelModel, type Channel } from 'amqplib'
import { EXCHANGE } from './contracts'
import { log } from '../observability/logger'

// amqplib v0.10+ : amqp.connect() returns ChannelModel, which is what owns createChannel.
let connection: ChannelModel | null = null
let channel: Channel | null = null

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Open connection + channel. Retries on startup — RabbitMQ may not be ready yet. */
export async function connect(url: string, attempts = 10, delayMs = 2000): Promise<void> {
  for (let i = 1; i <= attempts; i++) {
    try {
      connection = await amqp.connect(url)
      channel = await connection.createChannel()
      await channel.assertExchange(EXCHANGE, 'topic', { durable: true })
      log().info('connected to RabbitMQ')
      return
    } catch (err) {
      log().warn({ attempt: i, attempts, err: (err as Error).message }, 'rabbitmq connect failed')
      if (i === attempts) throw err
      await sleep(delayMs)
    }
  }
}

export function getChannel(): Channel {
  if (!channel) throw new Error('events channel not initialised — call connect() first')
  return channel
}

export function isConnected(): boolean {
  return channel !== null
}

export async function close(): Promise<void> {
  try {
    await channel?.close()
    await connection?.close()
  } finally {
    channel = null
    connection = null
  }
}

export const __setChannelForTests = (c: Channel | null) => {
  channel = c
}
