// Phase 17b — Prometheus metrics with RED instrumentation.
// Same shape as order-service/src/observability/metrics.ts.
import { Registry, Counter, Histogram, collectDefaultMetrics } from 'prom-client'
import type { Request, Response, NextFunction } from 'express'

export const registry = new Registry()
collectDefaultMetrics({ register: registry, prefix: 'nodejs_' })
registry.setDefaultLabels({ service: process.env.SERVICE_NAME ?? 'restaurant-service' })

export const httpRequestsTotal = new Counter({
  name: 'http_requests_total',
  help: 'count of HTTP requests by method, route template, and status code',
  labelNames: ['method', 'route', 'status'],
  registers: [registry],
})

export const httpRequestDuration = new Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
})

// Block G — async event-handler latency, mirrored from order-service so the
// RED dashboard picks up the order.rated consumer the same way it sees the
// saga consumer.
export const eventProcessingDuration = new Histogram({
  name: 'event_processing_duration_seconds',
  help: 'AMQP event handler duration in seconds, outcome=success|failure',
  labelNames: ['event', 'outcome'],
  buckets: [0.001, 0.01, 0.05, 0.1, 0.5, 1, 5, 10],
  registers: [registry],
})

export function httpMetricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (req.path === '/metrics') return next()
  const endTimer = httpRequestDuration.startTimer()
  res.on('finish', () => {
    const route = (req.route?.path as string | undefined) ?? req.path
    const labels = { method: req.method, route, status: String(res.statusCode) }
    httpRequestsTotal.inc(labels)
    endTimer(labels)
  })
  next()
}

export async function metricsHandler(_req: Request, res: Response): Promise<void> {
  res.setHeader('Content-Type', registry.contentType)
  res.send(await registry.metrics())
}
