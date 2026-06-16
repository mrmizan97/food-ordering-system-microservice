import express from 'express'
import { correlationId } from './middlewares/correlation-id'
import { errorHandler } from './middlewares/error-handler'
import { prisma } from './config/db'
import { driversRouter } from './routes/drivers.routes'
import { assignmentsRouter } from './routes/assignments.routes'
import { httpMetricsMiddleware, metricsHandler } from './observability/metrics'

export function createApp() {
  const app = express()

  app.use(express.json())
  app.use(correlationId)
  app.use(httpMetricsMiddleware)

  app.get('/health', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`
      res.json({ status: 'ok', service: 'delivery-service', db: 'up' })
    } catch {
      res.status(503).json({ status: 'degraded', service: 'delivery-service', db: 'down' })
    }
  })

  app.get('/metrics', metricsHandler)

  app.use('/drivers', driversRouter)
  app.use('/assignments', assignmentsRouter)

  app.use((_req, res) => res.status(404).json({ error: 'route not found' }))
  app.use(errorHandler)

  return app
}
