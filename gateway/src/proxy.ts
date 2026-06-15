// raw reverse proxy — no library, so the mechanics stay visible (this is a learning project).
// Streams the incoming request to the upstream service and streams the response back.
import http from 'node:http'
import type { Request, Response } from 'express'
import { matchRoute, type RouteTable } from './routes'
import { log } from './observability/logger'

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
])

// identity headers are minted by the gateway, never trusted from the client (anti-spoofing)
const IDENTITY = new Set(['x-user-id', 'x-user-role'])

export interface ProxyOptions {
  timeoutMs?: number
}

export function makeProxy(table: RouteTable, opts: ProxyOptions = {}) {
  const timeoutMs = opts.timeoutMs ?? Number(process.env.PROXY_TIMEOUT_MS ?? 10_000)

  return function proxy(req: Request, res: Response) {
    const route = matchRoute(table, req.url)
    if (!route) {
      return res.status(404).json({ error: 'route not found' })
    }

    const headers: Record<string, string | string[]> = {}
    for (const [name, value] of Object.entries(req.headers)) {
      if (!HOP_BY_HOP.has(name) && !IDENTITY.has(name) && value !== undefined) headers[name] = value
    }
    // correlation-id middleware already seeded req.id; make sure the upstream sees it
    headers['x-request-id'] = req.id
    headers['x-forwarded-for'] = req.socket.remoteAddress ?? ''
    // auth middleware verified the token; forward the identity it vouches for
    if (req.user) {
      headers['x-user-id'] = req.user.id
      headers['x-user-role'] = req.user.role
    }

    const upstream = http.request(
      {
        hostname: route.target.hostname,
        port: route.target.port,
        path: req.url,
        method: req.method,
        headers,
        timeout: timeoutMs,
      },
      (upstreamRes) => {
        res.status(upstreamRes.statusCode ?? 502)
        for (const [name, value] of Object.entries(upstreamRes.headers)) {
          if (!HOP_BY_HOP.has(name) && value !== undefined) res.setHeader(name, value)
        }
        upstreamRes.pipe(res)
      },
    )

    upstream.on('timeout', () => {
      upstream.destroy(new Error('upstream timeout'))
    })

    upstream.on('error', (err) => {
      log().error(
        { method: req.method, path: req.url, target: route.target.host, err: err.message },
        'proxy upstream error',
      )
      if (res.headersSent) return res.end()
      const timedOut = err.message === 'upstream timeout'
      res
        .status(timedOut ? 504 : 502)
        .json({ error: timedOut ? 'upstream timed out' : 'upstream unavailable' })
    })

    req.pipe(upstream)
  }
}
