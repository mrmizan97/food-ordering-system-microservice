// Phase 17c — load OTel tracing FIRST so auto-instrumentations patch http /
// express / amqplib / @prisma/client at module load time. Putting any other
// import above this line silently disables those spans.
import './observability/tracing'
// graceful shutdown — required for clean container lifecycle (Phase 6) and zero-downtime deploys
import { createApp } from './app'
import { env } from './config/env'
import { prisma } from './config/db'
import { close as closeEvents, connect as connectEvents } from './events/connection'
import { startConsumer } from './events/consumer'
import { handleDeliveryEvent, handlePaymentEvent } from './events/handlers'
import { startOutboxRelay, stopOutboxRelay } from './events/relay'
import { attachLiveServer } from './ws/live-server'
import { log } from './observability/logger'

const app = createApp()
const server = app.listen(env.PORT, () => {
  log().info({ port: env.PORT }, 'order-service listening')
})

// Block F — attach the WebSocket live-tracking server to the same http.Server
// so the upgrade flow shares port 4003 with the HTTP API. Path is
// /orders/:id/live; the gateway proxies the upgrade so customers hit :4000.
attachLiveServer(server)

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
      // Block E — separate queue for delivery events so the saga handler stays
      // focused on payment.* and the two queues can be scaled independently.
      await startConsumer({
        queue: 'order-service.delivery-events',
        routingKeys: ['delivery.picked_up', 'delivery.delivered', 'delivery.unassigned'],
        handler: handleDeliveryEvent,
      })
      // Phase 9 — drain the OutboxEvent table. Polling; LISTEN/NOTIFY is the prod swap.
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
