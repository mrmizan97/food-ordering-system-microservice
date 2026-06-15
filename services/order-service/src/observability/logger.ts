// Phase 17 — structured logging.
//
// Two problems Pino + AsyncLocalStorage solve:
//
//   1. JSON-per-line logs are what Loki/Grafana want — `service`, `level`,
//      `requestId` become indexable labels instead of brittle prefix-grep.
//
//   2. The correlation id (and now also the OpenTelemetry traceId) need to
//      ride along on EVERY log call without being plumbed through every
//      function signature. AsyncLocalStorage is Node's built-in answer:
//      one `als.run({ requestId }, () => ...)` at the request edge and any
//      logger call inside that async tree sees the id.
//
// Output stays on stdout — Promtail (docker-side) ships it to Loki. No app-side
// network calls, no Loki client lib, no auth: a service crash never blocks logs.
import pino from 'pino'
import { AsyncLocalStorage } from 'node:async_hooks'

interface LogContext {
  requestId?: string
  traceId?: string
  spanId?: string
}

export const als = new AsyncLocalStorage<LogContext>()

const base = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  // single line per record so Promtail can tag it; no pretty-printing in containers
  base: { service: process.env.SERVICE_NAME ?? 'order-service' },
  // ISO timestamps Grafana understands out of the box
  timestamp: () => `,"ts":"${new Date().toISOString()}"`,
  formatters: {
    level: (label) => ({ level: label }),
  },
})

/** Returns a logger pre-bound with the current request's correlation context. */
export function log() {
  const ctx = als.getStore()
  return ctx ? base.child(ctx) : base
}

/** Run `fn` with the given correlation context attached to every log call inside it. */
export function runWith<T>(ctx: LogContext, fn: () => T): T {
  return als.run(ctx, fn)
}
