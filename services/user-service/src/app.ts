// express wiring — DB-aware /health is what a service registry or load balancer probes
import express from 'express'
import { correlationId } from './middlewares/correlation-id'
import { errorHandler } from './middlewares/error-handler'
import { prisma } from './config/db'
import { usersRouter } from './routes/users.routes'
import { authRouter } from './routes/auth.routes'
import { addressesRouter } from './routes/addresses.routes'
import { httpMetricsMiddleware, metricsHandler } from './observability/metrics'

export function createApp() {
  const app = express()

  app.use(express.json())
  app.use(correlationId)
  app.use(httpMetricsMiddleware)

  app.get('/health', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`
      res.json({ status: 'ok', service: 'user-service', db: 'up' })
    } catch {
      res.status(503).json({ status: 'degraded', service: 'user-service', db: 'down' })
    }
  })

  app.get('/metrics', metricsHandler)

  app.use('/auth', authRouter)
  // Block A — mounted BEFORE /users so '/users/me/addresses' isn't swallowed by
  // the /:id matcher inside usersRouter.
  app.use('/users/me/addresses', addressesRouter)
  app.use('/users', usersRouter)

  app.use((_req, res) => res.status(404).json({ error: 'route not found' }))

  app.use(errorHandler)

  return app
}
