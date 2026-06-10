// graceful shutdown — required for clean container lifecycle (Phase 6) and zero-downtime deploys
import { createApp } from './app'
import { env } from './config/env'
import { prisma } from './config/db'

const app = createApp()
const server = app.listen(env.PORT, () => {
  console.log(`notification-service listening on http://localhost:${env.PORT}`)
})

async function shutdown(signal: string) {
  console.log(`[${signal}] shutting down...`)
  server.close(async () => {
    await prisma.$disconnect()
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 10_000).unref()
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
