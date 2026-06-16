// Phase 17c — load OTel tracing FIRST so amqplib / express / @prisma/client
// get auto-instrumented at module load time.
import './observability/tracing'
// graceful shutdown — required for clean container lifecycle (Phase 6) and zero-downtime deploys
import { createApp } from './app'
import { env } from './config/env'
import { prisma } from './config/db'
import { close as closeEvents, connect as connectEvents } from './events/connection'
import { startConsumer } from './events/consumer'
import { handleEvent } from './events/handlers'
import { log } from './observability/logger'

const app = createApp()
const server = app.listen(env.PORT, () => {
  log().info({ port: env.PORT }, 'notification-service listening')
})

// Phase 3 + 4 — bind to every event we want to record. Each one becomes one
// Notification row. order.confirmed is Phase 4's "tell the restaurant" message.
if (env.RABBITMQ_URL) {
  ;(async () => {
    try {
      await connectEvents(env.RABBITMQ_URL!)
      await startConsumer({
        queue: 'notification-service.events',
        routingKeys: ['order.created', 'payment.succeeded', 'payment.failed', 'order.confirmed'],
        handler: handleEvent,
      })
    } catch (err) {
      log().warn({ err: (err as Error).message }, 'giving up on RabbitMQ')
    }
  })()
}

async function shutdown(signal: string) {
  log().info({ signal }, 'shutting down')
  server.close(async () => {
    await closeEvents()
    await prisma.$disconnect()
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 10_000).unref()
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
