// graceful shutdown — required for clean container lifecycle (Phase 6) and zero-downtime deploys
import { createApp } from './app'
import { env } from './config/env'
import { prisma } from './config/db'
import { close as closeEvents, connect as connectEvents } from './events/connection'
import { startConsumer } from './events/consumer'
import { handleEvent } from './events/handlers'

const app = createApp()
const server = app.listen(env.PORT, () => {
  console.log(`notification-service listening on http://localhost:${env.PORT}`)
})

// Phase 3 — connect + start the consumer. We bind to all 3 event keys so each one
// becomes one Notification row.
if (env.RABBITMQ_URL) {
  ;(async () => {
    try {
      await connectEvents(env.RABBITMQ_URL!)
      await startConsumer({
        queue: 'notification-service.events',
        routingKeys: ['order.created', 'payment.succeeded', 'payment.failed'],
        handler: handleEvent,
      })
    } catch (err) {
      console.warn('[events] giving up on RabbitMQ:', (err as Error).message)
    }
  })()
}

async function shutdown(signal: string) {
  console.log(`[${signal}] shutting down...`)
  server.close(async () => {
    await closeEvents()
    await prisma.$disconnect()
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 10_000).unref()
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
