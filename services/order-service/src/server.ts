// graceful shutdown — required for clean container lifecycle (Phase 6) and zero-downtime deploys
import { createApp } from './app'
import { env } from './config/env'
import { prisma } from './config/db'
import { close as closeEvents, connect as connectEvents } from './events/connection'
import { startConsumer } from './events/consumer'
import { handlePaymentEvent } from './events/handlers'
import { startOutboxRelay, stopOutboxRelay } from './events/relay'

const app = createApp()
const server = app.listen(env.PORT, () => {
  console.log(`order-service listening on http://localhost:${env.PORT}`)
})

// Phase 3 + 4 — connect to RabbitMQ + start the saga consumer.
// Non-fatal: if the broker is down the HTTP API still works (orders sit in
// AWAITING_PAYMENT until the broker recovers and payment events flow).
if (env.RABBITMQ_URL) {
  ;(async () => {
    try {
      await connectEvents(env.RABBITMQ_URL!)
      await startConsumer({
        queue: 'order-service.events',
        routingKeys: ['payment.succeeded', 'payment.failed'],
        handler: handlePaymentEvent,
      })
      // Phase 9 — drain the OutboxEvent table. Polling; LISTEN/NOTIFY is the prod swap.
      startOutboxRelay()
    } catch (err) {
      console.warn('[events] giving up on RabbitMQ:', (err as Error).message)
    }
  })()
}

async function shutdown(signal: string) {
  console.log(`[${signal}] shutting down...`)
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
