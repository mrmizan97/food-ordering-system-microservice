// Block F — WebSocket server for live order tracking.
//
// Path: /orders/:id/live
// Authz: same headers the HTTP layer uses (x-user-id, x-user-role minted by
// the gateway). The customer of the order, or any ADMIN, can subscribe;
// everyone else gets 403.
//
// Flow on connect:
//   1. Read identity headers and orderId from the URL
//   2. Load the order; deny if not the customer / not ADMIN
//   3. Send the current status as a "snapshot" message so the client doesn't
//      race the first server-pushed event
//   4. Subscribe to liveBus; forward each matching event as JSON
//   5. On close, unsubscribe
import type { Server, IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer, WebSocket } from 'ws'
import { prisma } from '../config/db'
import { liveBus } from '../events/live-bus'
import { log } from '../observability/logger'

const LIVE_PATH_RE = /^\/orders\/(\d+)\/live(?:\?.*)?$/

interface Identity {
  userId: number
  role: 'CUSTOMER' | 'RESTAURANT_OWNER' | 'DELIVERY_AGENT' | 'ADMIN'
}

function parseIdentity(req: IncomingMessage): Identity | null {
  const rawId = req.headers['x-user-id']
  const rawRole = req.headers['x-user-role']
  const idValue = Array.isArray(rawId) ? rawId[0] : rawId
  const roleValue = Array.isArray(rawRole) ? rawRole[0] : rawRole
  const userId = Number(idValue)
  if (!Number.isInteger(userId) || userId <= 0) return null
  if (
    roleValue !== 'CUSTOMER' &&
    roleValue !== 'RESTAURANT_OWNER' &&
    roleValue !== 'DELIVERY_AGENT' &&
    roleValue !== 'ADMIN'
  ) {
    return null
  }
  return { userId, role: roleValue }
}

function abortHandshake(socket: Duplex, code: number, reason: string) {
  // minimal HTTP response; ws's own handshake hasn't started yet.
  socket.write(`HTTP/1.1 ${code} ${reason}\r\n\r\n`)
  socket.destroy()
}

export function attachLiveServer(server: Server): WebSocketServer {
  // noServer mode: we own the upgrade decision so we can do authz BEFORE
  // accepting the WebSocket handshake.
  const wss = new WebSocketServer({ noServer: true })

  server.on('upgrade', async (req, socket, head) => {
    try {
      const url = req.url ?? ''
      const match = LIVE_PATH_RE.exec(url)
      if (!match) return abortHandshake(socket, 404, 'Not Found')

      const orderId = Number(match[1])
      const identity = parseIdentity(req)
      if (!identity) return abortHandshake(socket, 401, 'Unauthorized')

      const order = await prisma.order.findUnique({
        where: { id: orderId },
        select: { id: true, status: true, customerId: true },
      })
      if (!order) return abortHandshake(socket, 404, 'Not Found')

      if (identity.role !== 'ADMIN' && order.customerId !== identity.userId) {
        return abortHandshake(socket, 403, 'Forbidden')
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req, { orderId, status: order.status })
      })
    } catch (err) {
      log().error({ err: (err as Error).message }, 'ws upgrade failed')
      abortHandshake(socket, 500, 'Internal Server Error')
    }
  })

  wss.on('connection', (ws: WebSocket, _req: IncomingMessage, ctx: { orderId: number; status: string }) => {
    // 1) send the snapshot so the client has the current state immediately
    safeSend(ws, { type: 'snapshot', orderId: ctx.orderId, status: ctx.status, at: new Date().toISOString() })

    // 2) subscribe to live updates for THIS order only
    const off = liveBus.onStatus((event) => {
      if (event.orderId !== ctx.orderId) return
      safeSend(ws, { type: 'status', orderId: event.orderId, status: event.status, at: event.at })
    })

    // 3) cleanup on close
    ws.on('close', () => off())
    ws.on('error', () => off())
  })

  return wss
}

function safeSend(ws: WebSocket, payload: object) {
  if (ws.readyState !== WebSocket.OPEN) return
  try {
    ws.send(JSON.stringify(payload))
  } catch {
    // swallow — a closed connection between readyState check + send is fine
  }
}
