// express wiring — NO express.json() here: the gateway must stream bodies through untouched,
// parsing them would consume the stream and break the proxy (and waste CPU at the edge).
import express from 'express'
import { correlationId } from './middlewares/correlation-id'
import { makeAuth } from './middlewares/auth'
import { makeRateLimit } from './middlewares/rate-limit'
import { makeProxy } from './proxy'
import type { RouteTable } from './routes'
import { makeHttpMetricsMiddleware, metricsHandler } from './observability/metrics'

export function createApp(table: RouteTable) {
  const app = express()
  app.disable('x-powered-by')
  // trust the immediate reverse-proxy hop for req.ip (compose network, single hop in dev)
  app.set('trust proxy', 1)

  app.use(correlationId)
  // Phase 17b — record RED metrics; route label = matched table prefix so cardinality stays bounded.
  app.use(makeHttpMetricsMiddleware(table))

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'api-gateway' })
  })

  // Phase 17b — Prometheus scrape endpoint.
  app.get('/metrics', metricsHandler)

  // auth must run first so req.user is set when the rate limiter keys by user id;
  // /auth/* is allowlisted inside makeAuth(), so register/login still reach the limiter
  app.use(makeAuth())
  app.use(makeRateLimit())
  app.use(makeProxy(table))

  return app
}
