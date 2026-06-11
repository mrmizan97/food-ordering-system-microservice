// graceful shutdown — same lifecycle contract as every other service in the stack
import { createApp } from './app'
import { loadRoutes } from './routes'

const PORT = Number(process.env.PORT ?? 4000)

const table = loadRoutes()
const app = createApp(table)
const server = app.listen(PORT, () => {
  console.log(`api-gateway listening on http://localhost:${PORT}`)
  for (const r of table) console.log(`  ${r.prefix} -> ${r.target.origin}`)
})

function shutdown(signal: string) {
  console.log(`[${signal}] shutting down...`)
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(1), 10_000).unref()
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
