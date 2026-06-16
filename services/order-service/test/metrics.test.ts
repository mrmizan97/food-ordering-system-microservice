// Phase 17b — Prometheus metrics endpoint + middleware.
//
// We exercise the real Express app (createApp) with prisma mocked. /health is
// the easiest non-trivial route to drive — it has a well-defined route template,
// 200/503 status branches, and no auth requirement.
//
// What we verify:
//   - GET /metrics returns Prometheus text format with the expected headers
//   - After a request, http_requests_total carries that request's method+route+status
//   - http_request_duration_seconds histogram observes the request
//   - /metrics itself is excluded so scrape traffic doesn't dominate the dashboard

jest.mock('../src/config/db', () => ({
  prisma: {
    $queryRaw: jest.fn(),
    $disconnect: jest.fn(),
  },
}))

import request from 'supertest'
import { createApp } from '../src/app'
import { prisma } from '../src/config/db'
import { registry, httpRequestsTotal } from '../src/observability/metrics'

const mocked = prisma as unknown as { $queryRaw: jest.Mock }
const app = createApp()

beforeEach(() => {
  // wipe sample state between tests; the registry itself stays alive
  registry.resetMetrics()
  mocked.$queryRaw.mockReset()
})

describe('GET /metrics', () => {
  it('returns Prometheus text format', async () => {
    const res = await request(app).get('/metrics')
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toMatch(/text\/plain/)
    // sample names we always export
    expect(res.text).toMatch(/^# HELP http_requests_total/m)
    expect(res.text).toMatch(/^# TYPE http_request_duration_seconds histogram/m)
    expect(res.text).toMatch(/^# HELP nodejs_/m)
  })

  it('does not observe its own scrape (excluded from the http histogram)', async () => {
    // hit /metrics twice; http_requests_total{route="/metrics"} must NOT appear
    await request(app).get('/metrics')
    const res = await request(app).get('/metrics')
    expect(res.text).not.toMatch(/route="\/metrics"/)
  })
})

describe('http metrics middleware', () => {
  it('records method+route+status after a real request finishes', async () => {
    mocked.$queryRaw.mockResolvedValueOnce([{ '?column?': 1 }])

    await request(app).get('/health')
    const counter = await httpRequestsTotal.get()
    const sample = counter.values.find(
      (v) => v.labels.method === 'GET' && v.labels.route === '/health' && v.labels.status === '200',
    )
    expect(sample).toBeDefined()
    expect(sample!.value).toBe(1)
  })

  it('falls back to req.path for 404s (no matched route)', async () => {
    await request(app).get('/no-such-thing')
    const counter = await httpRequestsTotal.get()
    const sample = counter.values.find(
      (v) => v.labels.status === '404' && typeof v.labels.route === 'string',
    )
    expect(sample).toBeDefined()
  })
})
