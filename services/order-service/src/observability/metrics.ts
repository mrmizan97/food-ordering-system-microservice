// Phase 17b — Prometheus metrics with RED instrumentation.
//
// "RED" = Rate, Errors, Duration. The three numbers that tell you whether a
// service is healthy without knowing what it does:
//   - Rate:     requests per second  → http_requests_total (rate over time)
//   - Errors:   % of requests failing → same counter, filtered by status>=500
//   - Duration: latency percentiles  → http_request_duration_seconds histogram
//
// We expose a /metrics endpoint that Prometheus scrapes every 5s. The output
// is the Prometheus text format — a series of lines like
//   http_requests_total{method="GET",route="/orders",status="200"} 142
// — that Prometheus parses into time-series points.
//
// Async-event work isn't visible to HTTP metrics; we add a separate histogram
// `event_processing_duration_seconds` that the consumer wrapper records into.
// Without it, a broken saga would look healthy on the RED dashboard.
//
// Why a dedicated `Registry` instead of the prom-client default? Tests reuse
// one Node process across files, so the global default would accumulate counts
// across test cases and leak between suites. Each service owns its own.
import { Registry, Counter, Histogram, collectDefaultMetrics } from 'prom-client'
import type { Request, Response, NextFunction } from 'express'

export const registry = new Registry()

// process-level numbers Node services need at a glance (heap, event loop, fds, GC)
collectDefaultMetrics({ register: registry, prefix: 'nodejs_' })

const SERVICE_LABEL = process.env.SERVICE_NAME ?? 'order-service'
registry.setDefaultLabels({ service: SERVICE_LABEL })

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
  // buckets tuned for typical web latencies: 1ms..10s, log-ish spacing
  buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
})

export const eventProcessingDuration = new Histogram({
  name: 'event_processing_duration_seconds',
  help: 'AMQP event handler duration in seconds, outcome=success|failure',
  labelNames: ['event', 'outcome'],
  buckets: [0.001, 0.01, 0.05, 0.1, 0.5, 1, 5, 10],
  registers: [registry],
})

/**
 * Express middleware that records one (count, duration) sample per request
 * AFTER Express has matched the route — so the `route` label gets the route
 * template (`/orders/:id`) not the concrete URL (`/orders/123`). High-cardinality
 * labels destroy Prometheus storage; route templates fix that.
 *
 * Mount this once near the top of the middleware chain — it doesn't observe
 * until `res` finishes, so it doesn't matter where exactly, but it must run
 * BEFORE the routes themselves so it can attach the `finish` listener.
 *
 * The /metrics endpoint is excluded from observation so scrape traffic doesn't
 * dominate the dashboard and infinitely-recurse into its own histogram.
 */
export function httpMetricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (req.path === '/metrics') return next()
  const endTimer = httpRequestDuration.startTimer()
  res.on('finish', () => {
    // req.route is populated after Express matches; falls back to req.path for 404s
    const route = (req.route?.path as string | undefined) ?? req.path
    const labels = {
      method: req.method,
      route,
      status: String(res.statusCode),
    }
    httpRequestsTotal.inc(labels)
    endTimer(labels)
  })
  next()
}

/** GET /metrics handler — Prometheus text format. */
export async function metricsHandler(_req: Request, res: Response): Promise<void> {
  res.setHeader('Content-Type', registry.contentType)
  res.send(await registry.metrics())
}
