// Phase 17c — load OTel tracing FIRST so http / express / @prisma/client get
// auto-instrumented at module load time.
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
  log().info({ port: env.PORT }, 'restaurant-service listening')
})

// Block G — connect to RabbitMQ + start the order.rated consumer.
// Non-fatal: HTTP keeps serving if the broker is down (the rating aggregate
// just stops advancing until the broker comes back).
if (env.RABBITMQ_URL) {
  ;(async () => {
    try {
      await connectEvents(env.RABBITMQ_URL!)
      await startConsumer({
        queue: 'restaurant-service.events',
        routingKeys: ['order.rated'],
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
