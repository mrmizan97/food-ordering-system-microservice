// express wiring — NO express.json() here: the gateway must stream bodies through untouched,
// parsing them would consume the stream and break the proxy (and waste CPU at the edge).
import express from 'express'
import { correlationId } from './middlewares/correlation-id'
import { makeProxy } from './proxy'
import type { RouteTable } from './routes'

export function createApp(table: RouteTable) {
  const app = express()
  app.disable('x-powered-by')

  app.use(correlationId)

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'api-gateway' })
  })

  app.use(makeProxy(table))

  return app
}
