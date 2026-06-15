// Phase 9 — outbox relay (poller).
//
// The relay is the only thing that talks to RabbitMQ for publishing. It:
//   1. polls OutboxEvent for rows where sentAt IS NULL, oldest first
//   2. publishes each to the broker (carrying eventId in the headers)
//   3. on success: stamps sentAt so the row is not republished
//   4. on failure: bumps `attempts` and stores `lastError`, leaves sentAt NULL
//      so the next tick retries — the relay never gives up
//
// Order matters within a single relay tick (oldest first), but we do not promise
// strict per-aggregate ordering across ticks — consumers must be idempotent
// regardless. eventId-based dedup at the consumer makes this safe.
//
// Latency: poll interval defaults to 500ms — low enough to feel snappy while
// learning, high enough to be DB-friendly. Production setups swap polling for
// Postgres LISTEN/NOTIFY or logical replication (Debezium); the relay interface
// (`start`/`stop`) doesn't change.
import { prisma } from '../config/db'
import type { DomainEvent } from './contracts'
import { isConnected, publishOutboxMessage } from './publisher'
import { log } from '../observability/logger'

interface RelayOptions {
  intervalMs?: number
  batchSize?: number
}

let timer: NodeJS.Timeout | null = null
let running = false

export function startOutboxRelay(opts: RelayOptions = {}): void {
  const intervalMs = opts.intervalMs ?? 500
  const batchSize = opts.batchSize ?? 50

  const tick = async () => {
    if (running) return // never overlap a tick — prevents double-publish under slow DB
    running = true
    try {
      if (!isConnected()) return // broker down — leave rows pending; we'll retry next tick
      const rows = await prisma.outboxEvent.findMany({
        where: { sentAt: null },
        orderBy: { createdAt: 'asc' },
        take: batchSize,
      })
      for (const row of rows) {
        try {
          publishOutboxMessage(
            { type: row.type, payload: row.payload as unknown } as unknown as DomainEvent,
            row.eventId,
            row.requestId ?? undefined,
          )
          await prisma.outboxEvent.update({
            where: { id: row.id },
            data: { sentAt: new Date() },
          })
        } catch (err) {
          await prisma.outboxEvent.update({
            where: { id: row.id },
            data: {
              attempts: { increment: 1 },
              lastError: (err as Error).message.slice(0, 500),
            },
          })
          // leave sentAt NULL — next tick retries
        }
      }
    } catch (err) {
      log().warn({ component: 'outbox-relay', err: (err as Error).message }, 'tick failed')
    } finally {
      running = false
    }
  }

  // run once immediately, then on interval
  void tick()
  timer = setInterval(() => void tick(), intervalMs)
  log().info({ component: 'outbox-relay', intervalMs, batchSize }, 'started')
}

export async function stopOutboxRelay(): Promise<void> {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  // wait for an in-flight tick to drain so we don't leave a publish half-done
  for (let i = 0; i < 50 && running; i++) {
    await new Promise((r) => setTimeout(r, 20))
  }
}
