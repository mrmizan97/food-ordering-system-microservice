// Phase 17c — load OTel tracing FIRST so http / express / amqplib /
// @prisma/client get auto-instrumented at module load time.
import './observability/tracing'
// graceful shutdown — required for clean container lifecycle (Phase 6) and zero-downtime deploys
import { createApp } from './app'
import { env } from './config/env'
import { prisma } from './config/db'
import { close as closeEvents, connect as connectEvents } from './events/connection'
import { startConsumer } from './events/consumer'
import { makeOrderCreatedHandler } from './events/handlers'
import { startOutboxRelay, stopOutboxRelay } from './events/relay'
import { log } from './observability/logger'

const app = createApp()
const server = app.listen(env.PORT, () => {
  log().info({ port: env.PORT }, 'payment-service listening')
})

// Phase 3 — connect + start the consumer in the background.
// If RabbitMQ is down the HTTP API still works (CRUD on /payments).
if (env.RABBITMQ_URL) {
  ;(async () => {
    try {
      await connectEvents(env.RABBITMQ_URL!)
      await startConsumer({
        queue: 'payment-service.events',
        routingKeys: ['order.created'],
        // Phase 9 — handler runs ProcessedEvent insert + Payment write + outbox
        // enqueue in one Prisma tx, so a redelivery is a unique-key conflict
        // and a noop rather than a second charge.
        handler: makeOrderCreatedHandler(),
      })
      // Phase 9 — drain OutboxEvent to RabbitMQ.
      startOutboxRelay()
    } catch (err) {
      log().warn({ err: (err as Error).message }, 'giving up on RabbitMQ')
    }
  })()
}

async function shutdown(signal: string) {
  log().info({ signal }, 'shutting down')
  server.close(async () => {
    await stopOutboxRelay()
    await closeEvents()
    await prisma.$disconnect()
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 10_000).unref()
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
