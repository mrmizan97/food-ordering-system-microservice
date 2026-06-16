// Phase 17c — load OTel tracing FIRST so http / express / @prisma/client get
// auto-instrumented at module load time.
import './observability/tracing'
// graceful shutdown — required for clean container lifecycle (Phase 6) and zero-downtime deploys
import { createApp } from './app'
import { env } from './config/env'
import { prisma } from './config/db'
import { log } from './observability/logger'

const app = createApp()
const server = app.listen(env.PORT, () => {
  log().info({ port: env.PORT }, 'restaurant-service listening')
})

async function shutdown(signal: string) {
  log().info({ signal }, 'shutting down')
  server.close(async () => {
    await prisma.$disconnect()
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 10_000).unref()
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
