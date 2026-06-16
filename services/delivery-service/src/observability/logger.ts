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
  base: { service: process.env.SERVICE_NAME ?? 'delivery-service' },
  timestamp: () => `,"ts":"${new Date().toISOString()}"`,
  formatters: { level: (label) => ({ level: label }) },
})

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
