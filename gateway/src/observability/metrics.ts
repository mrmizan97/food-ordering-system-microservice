// Phase 17b — Prometheus metrics with RED instrumentation. Gateway version.
//
// The gateway is a streaming reverse proxy, not Express-routed, so `req.route?.path`
// is undefined. We use the matched **route table prefix** (`/orders`, `/auth`, …)
// as the route label so cardinality stays bounded — same idea as the Express
// `route.path` template, just driven by services.json instead of router internals.
import { Registry, Counter, Histogram, collectDefaultMetrics } from 'prom-client'
import type { Request, Response, NextFunction } from 'express'
import { matchRoute, type RouteTable } from '../routes'

export const registry = new Registry()
collectDefaultMetrics({ register: registry, prefix: 'nodejs_' })
registry.setDefaultLabels({ service: process.env.SERVICE_NAME ?? 'api-gateway' })

export const httpRequestsTotal = new Counter({
  name: 'http_requests_total',
  help: 'count of HTTP requests by method, matched route prefix, and status code',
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

/**
 * Mount BEFORE the proxy so `res.on('finish')` is attached early. The route
 * label uses the longest-prefix match from `services.json` (e.g. `/orders`),
 * or falls back to the literal path for /health and 404s.
 */
export function makeHttpMetricsMiddleware(table: RouteTable) {
  return function httpMetricsMiddleware(req: Request, res: Response, next: NextFunction): void {
    if (req.path === '/metrics') return next()
    const endTimer = httpRequestDuration.startTimer()
    res.on('finish', () => {
      const matched = matchRoute(table, req.path)
      const route = matched?.prefix ?? req.path
      const labels = { method: req.method, route, status: String(res.statusCode) }
      httpRequestsTotal.inc(labels)
      endTimer(labels)
    })
    next()
  }
}

export async function metricsHandler(_req: Request, res: Response): Promise<void> {
  res.setHeader('Content-Type', registry.contentType)
  res.send(await registry.metrics())
}
