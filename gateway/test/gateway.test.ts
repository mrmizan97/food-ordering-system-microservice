// gateway behavior against a real (in-process) upstream — no docker needed.
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import request from 'supertest'
import { createApp } from '../src/app'
import { matchRoute, type RouteTable } from '../src/routes'

type Captured = { method?: string; url?: string; headers?: http.IncomingHttpHeaders; body?: string }

let upstream: http.Server
let captured: Captured
let table: RouteTable

beforeAll((done) => {
  upstream = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      captured = { method: req.method, url: req.url, headers: req.headers, body }
      if (req.url?.startsWith('/users/404')) {
        res.writeHead(404, { 'content-type': 'application/json' })
        return res.end(JSON.stringify({ error: 'user not found' }))
      }
      res.writeHead(200, { 'content-type': 'application/json', 'x-upstream': 'yes' })
      res.end(JSON.stringify({ ok: true, echo: body || undefined }))
    })
  })
  upstream.listen(0, () => {
    const port = (upstream.address() as AddressInfo).port
    table = [{ prefix: '/users', target: new URL(`http://127.0.0.1:${port}`) }]
    done()
  })
})

afterAll((done) => {
  upstream.close(done)
})

describe('proxy forwarding', () => {
  it('forwards GET with path + query and returns the upstream response', async () => {
    const res = await request(createApp(table)).get('/users/7?x=1')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true })
    expect(res.headers['x-upstream']).toBe('yes')
    expect(captured.url).toBe('/users/7?x=1')
    expect(captured.method).toBe('GET')
  })

  it('streams a POST body through untouched', async () => {
    const res = await request(createApp(table))
      .post('/users')
      .set('content-type', 'application/json')
      .send({ name: 'Zed' })
    expect(res.status).toBe(200)
    expect(captured.body).toBe('{"name":"Zed"}')
  })

  it('passes upstream error statuses through verbatim', async () => {
    const res = await request(createApp(table)).get('/users/404')
    expect(res.status).toBe(404)
    expect(res.body).toEqual({ error: 'user not found' })
  })
})

describe('correlation id', () => {
  it('seeds x-request-id when the client sends none', async () => {
    const res = await request(createApp(table)).get('/users/1')
    expect(res.headers['x-request-id']).toMatch(/[0-9a-f-]{36}/)
    expect(captured.headers?.['x-request-id']).toBe(res.headers['x-request-id'])
  })

  it('propagates a client-supplied x-request-id', async () => {
    const res = await request(createApp(table)).get('/users/1').set('x-request-id', 'corr-42')
    expect(res.headers['x-request-id']).toBe('corr-42')
    expect(captured.headers?.['x-request-id']).toBe('corr-42')
  })
})

describe('edge behavior', () => {
  it('404s unknown prefixes as JSON', async () => {
    const res = await request(createApp(table)).get('/nope/1')
    expect(res.status).toBe(404)
    expect(res.body).toEqual({ error: 'route not found' })
  })

  it('502s when the upstream is unreachable', async () => {
    const dead: RouteTable = [{ prefix: '/users', target: new URL('http://127.0.0.1:1') }]
    const res = await request(createApp(dead)).get('/users/1')
    expect(res.status).toBe(502)
    expect(res.body).toEqual({ error: 'upstream unavailable' })
  })

  it('answers /health locally without proxying', async () => {
    const res = await request(createApp(table)).get('/health')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ status: 'ok', service: 'api-gateway' })
  })
})

describe('route matching', () => {
  const t: RouteTable = [
    { prefix: '/menu-items', target: new URL('http://a:1') },
    { prefix: '/menu', target: new URL('http://b:2') },
  ]

  it('matches exact prefix, longest first', () => {
    expect(matchRoute(t, '/menu-items/3')?.target.hostname).toBe('a')
    expect(matchRoute(t, '/menu/3')?.target.hostname).toBe('b')
  })

  it('does not match partial path segments', () => {
    expect(matchRoute(t, '/menu-itemsXL')).toBeUndefined()
  })
})
