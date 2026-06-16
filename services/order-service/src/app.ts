// express wiring — DB-aware /health is what a service registry or load balancer probes
import express from 'express'
import { correlationId } from './middlewares/correlation-id'
import { errorHandler } from './middlewares/error-handler'
import { prisma } from './config/db'
import { ordersRouter } from './routes/orders.routes'
import { cartRouter } from './routes/cart.routes'
import { httpMetricsMiddleware, metricsHandler } from './observability/metrics'

export function createApp() {
  const app = express()

  app.use(express.json())
  app.use(correlationId)
  // Phase 17b — record RED metrics for every request EXCEPT /metrics itself.
  app.use(httpMetricsMiddleware)

  app.get('/health', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`
      res.json({ status: 'ok', service: 'order-service', db: 'up' })
    } catch {
      res.status(503).json({ status: 'degraded', service: 'order-service', db: 'down' })
    }
  })

  // Phase 17b — Prometheus scrape endpoint.
  app.get('/metrics', metricsHandler)

  app.use('/orders', ordersRouter)
  app.use('/cart', cartRouter)

  app.use((_req, res) => res.status(404).json({ error: 'route not found' }))

  app.use(errorHandler)

  return app
}
