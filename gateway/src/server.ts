// graceful shutdown — same lifecycle contract as every other service in the stack
import { createApp } from './app'
import { loadRoutes } from './routes'
import { log } from './observability/logger'

const PORT = Number(process.env.PORT ?? 4000)

const table = loadRoutes()
const app = createApp(table)
const server = app.listen(PORT, () => {
  log().info({ port: PORT, routes: table.length }, 'api-gateway listening')
  for (const r of table) log().info({ prefix: r.prefix, target: r.target.origin }, 'route')
})

function shutdown(signal: string) {
  log().info({ signal }, 'shutting down')
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(1), 10_000).unref()
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
