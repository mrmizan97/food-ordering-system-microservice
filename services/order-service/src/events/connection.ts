// Phase 3 — RabbitMQ connection helper.
//
// One connection per process, shared across publisher and (later) consumer. The connect
// step retries on startup because in docker-compose rabbitmq can take 10–20s after our
// container reports "started" before it actually accepts AMQP traffic. Without retries
// the service would crash on boot the first time and fail-restart-fail.
import amqp, { type ChannelModel, type Channel } from 'amqplib'
import { EXCHANGE } from './contracts'
import { log } from '../observability/logger'

// amqplib v0.10+ : amqp.connect() returns ChannelModel (wraps the raw connection +
// gives us createChannel). The older `Connection` type no longer has createChannel.
let connection: ChannelModel | null = null
let channel: Channel | null = null

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/**
 * Open a connection + channel and assert our shared topic exchange exists.
 * `assertExchange` is idempotent — every service can safely declare the same exchange.
 *
 * Retries `attempts` times with linear backoff. If it never connects we throw and
 * server.ts decides whether that's fatal (it isn't — orders can still be created).
 */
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

/** Get the open channel — throws if connect() was never called or failed. */
export function getChannel(): Channel {
  if (!channel) throw new Error('events channel not initialised — call connect() first')
  return channel
}

/** True if we have a live channel. Publisher uses this to "skip silently" when events are off. */
export function isConnected(): boolean {
  return channel !== null
}

/** Graceful shutdown — flush in-flight publishes, then close. */
export async function close(): Promise<void> {
  try {
    await channel?.close()
    await connection?.close()
  } finally {
    channel = null
    connection = null
  }
}

/** Test helper — swap in a fake channel without going through real amqplib. */
export const __setChannelForTests = (c: Channel | null) => {
  channel = c
}
