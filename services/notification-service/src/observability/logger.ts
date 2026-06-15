// Phase 17 — structured logging. Same shape as order-service's logger.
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
  base: { service: process.env.SERVICE_NAME ?? 'notification-service' },
  timestamp: () => `,"ts":"${new Date().toISOString()}"`,
  formatters: { level: (label) => ({ level: label }) },
})

export function log() {
  const ctx = als.getStore()
  return ctx ? base.child(ctx) : base
}

export function runWith<T>(ctx: LogContext, fn: () => T): T {
  return als.run(ctx, fn)
}
