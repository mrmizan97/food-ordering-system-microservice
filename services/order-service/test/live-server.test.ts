// Block F — WebSocket live tracking.
//
// We boot the real http server on an ephemeral port, attach attachLiveServer,
// then open a real WebSocket client. Prisma is mocked so the order lookup
// during the upgrade handshake is deterministic.

import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import WebSocket from 'ws'

jest.mock('../src/config/db', () => ({
  prisma: {
    order: { findUnique: jest.fn() },
    $queryRaw: jest.fn(),
    $disconnect: jest.fn(),
  },
}))

import { prisma } from '../src/config/db'
import { liveBus } from '../src/events/live-bus'
import { attachLiveServer } from '../src/ws/live-server'

const mocked = prisma as unknown as {
  order: { findUnique: jest.Mock }
}

function bootServer() {
  const server = createServer()
  const wss = attachLiveServer(server)
  return new Promise<{
    server: ReturnType<typeof createServer>
    wss: ReturnType<typeof attachLiveServer>
    url: string
  }>((resolve) => {
    server.listen(0, () => {
      const { port } = server.address() as AddressInfo
      resolve({ server, wss, url: `ws://127.0.0.1:${port}` })
    })
  })
}

function nextMessage(ws: WebSocket, timeoutMs = 1000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timed out waiting for ws message')), timeoutMs)
    ws.once('message', (raw) => {
      clearTimeout(t)
      resolve(JSON.parse(raw.toString()))
    })
    ws.once('error', (err) => {
      clearTimeout(t)
      reject(err)
    })
  })
}

function waitClose(ws: WebSocket, timeoutMs = 1000): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timed out waiting for close')), timeoutMs)
    ws.once('close', (code, reason) => {
      clearTimeout(t)
      resolve({ code, reason: reason.toString() })
    })
  })
}

// http upgrade-rejection cases close with a non-OK HTTP status; ws surfaces that
// as an 'unexpected-response' event.
function waitUnexpected(ws: WebSocket, timeoutMs = 1000): Promise<number> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timed out waiting for unexpected-response')), timeoutMs)
    ws.once('unexpected-response', (_req, res) => {
      clearTimeout(t)
      resolve(res.statusCode ?? 0)
    })
  })
}

describe('WebSocket /orders/:id/live (block F)', () => {
  let server: ReturnType<typeof createServer>
  let wss: ReturnType<typeof attachLiveServer>
  let url: string

  beforeEach(async () => {
    ;({ server, wss, url } = await bootServer())
  })

  afterEach(async () => {
    // Close the WSS first so any open client connections are terminated, then
    // the http server can close cleanly without hanging on dangling sockets.
    await new Promise<void>((resolve) => wss.close(() => resolve()))
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('404 when the order does not exist', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(null)
    const ws = new WebSocket(`${url}/orders/9999/live`, {
      headers: { 'x-user-id': '7', 'x-user-role': 'CUSTOMER' },
    })
    expect(await waitUnexpected(ws)).toBe(404)
  })

  it('401 when identity headers are missing', async () => {
    const ws = new WebSocket(`${url}/orders/42/live`)
    expect(await waitUnexpected(ws)).toBe(401)
  })

  it('403 when the caller is not the order\'s customer (and not ADMIN)', async () => {
    mocked.order.findUnique.mockResolvedValueOnce({ id: 42, status: 'CONFIRMED', customerId: 99 })
    const ws = new WebSocket(`${url}/orders/42/live`, {
      headers: { 'x-user-id': '7', 'x-user-role': 'CUSTOMER' },
    })
    expect(await waitUnexpected(ws)).toBe(403)
  })

  it('404 when the URL path doesn\'t match the live pattern', async () => {
    const ws = new WebSocket(`${url}/orders/42/wrong`)
    expect(await waitUnexpected(ws)).toBe(404)
  })

  it('opens for the order\'s customer and sends a snapshot first', async () => {
    mocked.order.findUnique.mockResolvedValueOnce({ id: 42, status: 'CONFIRMED', customerId: 7 })
    const ws = new WebSocket(`${url}/orders/42/live`, {
      headers: { 'x-user-id': '7', 'x-user-role': 'CUSTOMER' },
    })
    const snapshot = (await nextMessage(ws)) as { type: string; orderId: number; status: string }
    expect(snapshot.type).toBe('snapshot')
    expect(snapshot.orderId).toBe(42)
    expect(snapshot.status).toBe('CONFIRMED')
    ws.close()
    await waitClose(ws)
  })

  it('opens for ADMIN regardless of customerId', async () => {
    mocked.order.findUnique.mockResolvedValueOnce({ id: 42, status: 'CONFIRMED', customerId: 99 })
    const ws = new WebSocket(`${url}/orders/42/live`, {
      headers: { 'x-user-id': '1', 'x-user-role': 'ADMIN' },
    })
    const snapshot = await nextMessage(ws)
    expect((snapshot as { type: string }).type).toBe('snapshot')
    ws.close()
    await waitClose(ws)
  })

  it('forwards subsequent status events only for this orderId', async () => {
    mocked.order.findUnique.mockResolvedValueOnce({ id: 42, status: 'CONFIRMED', customerId: 7 })
    const ws = new WebSocket(`${url}/orders/42/live`, {
      headers: { 'x-user-id': '7', 'x-user-role': 'CUSTOMER' },
    })
    // consume snapshot
    await nextMessage(ws)
    // unrelated event — should NOT arrive
    liveBus.publishStatus({ orderId: 99, status: 'CANCELLED', at: '2026-06-16T01:00:00Z' })
    // relevant event — SHOULD arrive
    const relevant = nextMessage(ws)
    liveBus.publishStatus({ orderId: 42, status: 'PREPARING', at: '2026-06-16T01:01:00Z' })
    const msg = (await relevant) as { type: string; orderId: number; status: string }
    expect(msg.type).toBe('status')
    expect(msg.orderId).toBe(42)
    expect(msg.status).toBe('PREPARING')
    ws.close()
    await waitClose(ws)
  })

  it('unsubscribes on close (no leaked listeners)', async () => {
    mocked.order.findUnique.mockResolvedValueOnce({ id: 42, status: 'CONFIRMED', customerId: 7 })
    const before = liveBus.listenerCount('order:status')
    const ws = new WebSocket(`${url}/orders/42/live`, {
      headers: { 'x-user-id': '7', 'x-user-role': 'CUSTOMER' },
    })
    await nextMessage(ws) // snapshot received → connection's open handler ran
    // Server-side 'connection' may fire on the tick after the client sees the
    // snapshot, so let the event loop drain before measuring the peak.
    await new Promise((r) => setImmediate(r))
    const peak = liveBus.listenerCount('order:status')
    expect(peak).toBeGreaterThanOrEqual(before + 1)

    ws.close()
    await waitClose(ws)
    // The server-side WS's 'close' event (which is what triggers off()) fires
    // on its own tick after the client sees the close frame. Poll briefly
    // until the listener has been removed, rather than guessing a delay.
    for (let i = 0; i < 50 && liveBus.listenerCount('order:status') >= peak; i++) {
      await new Promise((r) => setTimeout(r, 10))
    }
    expect(liveBus.listenerCount('order:status')).toBe(peak - 1)
  })
})
