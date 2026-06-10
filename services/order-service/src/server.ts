// graceful shutdown — required for clean container lifecycle (Phase 6) and zero-downtime deploys
import { createApp } from './app'
import { env } from './config/env'
import { prisma } from './config/db'
import { close as closeEvents, connect as connectEvents } from './events/connection'

const app = createApp()
const server = app.listen(env.PORT, () => {
  console.log(`order-service listening on http://localhost:${env.PORT}`)
})

// Phase 3 — connect to RabbitMQ in the background. Non-fatal: orders can still be
// created without it (publisher logs + drops events when not connected).
if (env.RABBITMQ_URL) {
  connectEvents(env.RABBITMQ_URL).catch((err) =>
    console.warn('[events] giving up on RabbitMQ:', (err as Error).message),
  )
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
