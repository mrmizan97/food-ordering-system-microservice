// Phase 9 — outbox relay (poller). Same shape as order-service/src/events/relay.ts.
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
    if (running) return
    running = true
    try {
      if (!isConnected()) return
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
        }
      }
    } catch (err) {
      log().warn({ component: 'outbox-relay', err: (err as Error).message }, 'tick failed')
    } finally {
      running = false
    }
  }

  void tick()
  timer = setInterval(() => void tick(), intervalMs)
  log().info({ component: 'outbox-relay', intervalMs, batchSize }, 'started')
}

export async function stopOutboxRelay(): Promise<void> {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  for (let i = 0; i < 50 && running; i++) {
    await new Promise((r) => setTimeout(r, 20))
  }
}
