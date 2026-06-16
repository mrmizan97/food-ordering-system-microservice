// Phase 17c — load OTel tracing FIRST. The gateway is the FIRST hop in every
// trace; its http auto-instrumentation also injects `traceparent` on the
// outbound proxy request to the upstream service, which is what makes the
// trace continue end-to-end into order/user/restaurant/etc.
import './observability/tracing'
// graceful shutdown — same lifecycle contract as every other service in the stack
import { createApp } from './app'
import { loadRoutes } from './routes'
import { attachWebSocketProxy } from './ws-proxy'
import { log } from './observability/logger'

const PORT = Number(process.env.PORT ?? 4000)

const table = loadRoutes()
const app = createApp(table)
const server = app.listen(PORT, () => {
  log().info({ port: PORT, routes: table.length }, 'api-gateway listening')
  for (const r of table) log().info({ prefix: r.prefix, target: r.target.origin }, 'route')
})

// Block F — proxy the HTTP upgrade for /orders/:id/live to order-service.
attachWebSocketProxy(server, table)

function shutdown(signal: string) {
  log().info({ signal }, 'shutting down')
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(1), 10_000).unref()
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
