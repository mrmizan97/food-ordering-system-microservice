// Block F — WebSocket upgrade proxy.
//
// The existing HTTP proxy.ts only handles request/response cycles. WebSocket
// upgrades are a different beast — they hijack the TCP socket after the 101
// response, then frames flow in both directions until close. Express never
// sees these requests; we hook the underlying http.Server's 'upgrade' event.
//
// What we do on upgrade:
//   1. Match the URL against the same routes.json table the HTTP proxy uses.
//   2. Verify the JWT from the Authorization header (same algo pin as HTTP auth).
//   3. Open a TCP socket to the upstream service.
//   4. Forward the HTTP upgrade request (rewriting identity headers).
//   5. Pipe the two sockets together so frames flow both ways.
import { connect as tcpConnect } from 'node:net'
import type { Server, IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import jwt from 'jsonwebtoken'
import { matchRoute, type RouteTable } from './routes'
import { log } from './observability/logger'

interface VerifiedIdentity {
  id: string
  role: string
}

function abort(socket: Duplex, code: number, reason: string) {
  try {
    socket.write(`HTTP/1.1 ${code} ${reason}\r\n\r\n`)
  } finally {
    socket.destroy()
  }
}

function verifyAuth(req: IncomingMessage, secret: string): VerifiedIdentity | null {
  const header = req.headers.authorization
  if (!header || !header.startsWith('Bearer ')) return null
  try {
    const payload = jwt.verify(header.slice('Bearer '.length), secret, {
      algorithms: ['HS256'],
    }) as jwt.JwtPayload
    return { id: String(payload.sub), role: String(payload.role) }
  } catch {
    return null
  }
}

// Same hop-by-hop list the HTTP proxy uses — these must not be forwarded.
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  // not 'upgrade' or 'host' — both are needed for the WS handshake on the upstream side.
])

// Client-sent identity headers must be stripped — the gateway is the only
// thing that mints x-user-id / x-user-role for the upstream.
const IDENTITY = new Set(['x-user-id', 'x-user-role'])

function buildUpgradeRequest(
  req: IncomingMessage,
  target: URL,
  identity: VerifiedIdentity,
  requestId: string,
): string {
  const headers: string[] = []
  for (const [name, value] of Object.entries(req.headers)) {
    const key = name.toLowerCase()
    if (HOP_BY_HOP.has(key) && key !== 'connection' && key !== 'upgrade') continue
    if (IDENTITY.has(key)) continue
    if (Array.isArray(value)) {
      for (const v of value) headers.push(`${name}: ${v}`)
    } else if (value !== undefined) {
      headers.push(`${name}: ${value}`)
    }
  }
  // Override host so the upstream's server.headers lookup resolves; mint identity.
  headers.push(`Host: ${target.host}`)
  headers.push(`x-user-id: ${identity.id}`)
  headers.push(`x-user-role: ${identity.role}`)
  headers.push(`x-request-id: ${requestId}`)
  return `${req.method} ${req.url} HTTP/1.1\r\n${headers.join('\r\n')}\r\n\r\n`
}

export function attachWebSocketProxy(server: Server, table: RouteTable) {
  const secret = process.env.JWT_SECRET
  if (!secret) throw new Error('JWT_SECRET is required')

  server.on('upgrade', (req, clientSocket, head) => {
    const url = req.url ?? ''
    const route = matchRoute(table, url)
    if (!route) return abort(clientSocket, 404, 'Not Found')

    const identity = verifyAuth(req, secret)
    if (!identity) return abort(clientSocket, 401, 'Unauthorized')

    const requestId =
      (req.headers['x-request-id'] as string | undefined) ?? cryptoRandom()

    const upstream = tcpConnect(
      {
        host: route.target.hostname,
        port: Number(route.target.port) || (route.target.protocol === 'https:' ? 443 : 80),
      },
      () => {
        upstream.write(buildUpgradeRequest(req, route.target, identity, requestId))
        if (head && head.length > 0) upstream.write(head)
        upstream.pipe(clientSocket)
        clientSocket.pipe(upstream)
      },
    )

    upstream.on('error', (err) => {
      log().warn(
        { target: route.target.host, err: err.message, requestId },
        'ws proxy upstream error',
      )
      abort(clientSocket, 502, 'Bad Gateway')
    })

    clientSocket.on('error', () => upstream.destroy())
    clientSocket.on('close', () => upstream.destroy())
    upstream.on('close', () => clientSocket.destroy())
  })
}

function cryptoRandom(): string {
  // tiny inline fallback; the gateway's correlation middleware doesn't run on
  // upgrade since Express never sees the request.
  return (
    Math.random().toString(36).slice(2) +
    Date.now().toString(36) +
    Math.random().toString(36).slice(2)
  )
}
