// Phase 17 — structured logging. Same shape as order-service's logger; see that
// file for the full rationale (JSON-per-line for Loki, AsyncLocalStorage to thread
// the request id without plumbing it through every function signature).
import pino from 'pino'
import { AsyncLocalStorage } from 'node:async_hooks'
import { trace, context } from '@opentelemetry/api'

interface LogContext {
  requestId?: string
  traceId?: string
  spanId?: string
}

export const als = new AsyncLocalStorage<LogContext>()

const base = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: { service: process.env.SERVICE_NAME ?? 'payment-service' },
  timestamp: () => `,"ts":"${new Date().toISOString()}"`,
  formatters: { level: (label) => ({ level: label }) },
})

/** Phase 17c — augments the request-id store with the live OpenTelemetry
 *  traceId/spanId so every log line is deep-linkable in Grafana. */
export function log() {
  const stored = als.getStore() ?? {}
  const span = trace.getSpan(context.active())
  const spanCtx = span?.spanContext()
  const traceCtx =
    spanCtx && spanCtx.traceId !== '00000000000000000000000000000000'
      ? { traceId: spanCtx.traceId, spanId: spanCtx.spanId }
      : {}
  const merged = { ...stored, ...traceCtx }
  return Object.keys(merged).length > 0 ? base.child(merged) : base
}

export function runWith<T>(ctx: LogContext, fn: () => T): T {
  return als.run(ctx, fn)
}
