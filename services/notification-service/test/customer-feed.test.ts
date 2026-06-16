// Block I — customer-facing notification read API. Prisma mocked.
//
// Two endpoints under test: GET /notifications/me (unread-first) and
// POST /notifications/:id/read. Both are scoped to the caller's customerId
// via the gateway-minted x-user-id header.

import request from 'supertest'
import type { Test as SupertestTest } from 'supertest'

type Role = 'CUSTOMER' | 'RESTAURANT_OWNER' | 'DELIVERY_AGENT' | 'ADMIN'
const authed = (req: SupertestTest, id = 7, role: Role = 'CUSTOMER') =>
  req.set('x-user-id', String(id)).set('x-user-role', role)

jest.mock('../src/config/db', () => ({
  prisma: {
    notification: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    $queryRaw: jest.fn(),
    $disconnect: jest.fn(),
  },
}))

import { createApp } from '../src/app'
import { prisma } from '../src/config/db'

const app = createApp()
const mocked = prisma as unknown as {
  notification: { findMany: jest.Mock; findUnique: jest.Mock; update: jest.Mock }
}

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 1,
  type: 'order.created',
  customerId: 7,
  recipient: 'mizan@test.com',
  payload: { orderId: 42 },
  readAt: null,
  sentAt: null,
  createdAt: new Date('2026-06-16T00:00:00Z'),
  updatedAt: new Date('2026-06-16T00:00:00Z'),
  ...overrides,
})

afterEach(() => {
  jest.clearAllMocks()
})

describe('GET /notifications/me', () => {
  it('401 if no caller identity', async () => {
    const res = await request(app).get('/notifications/me')
    expect(res.status).toBe(401)
    expect(mocked.notification.findMany).not.toHaveBeenCalled()
  })

  it('200 returns only the caller\'s rows, unread-first', async () => {
    mocked.notification.findMany.mockResolvedValueOnce([row()])
    const res = await authed(request(app).get('/notifications/me'))
    expect(res.status).toBe(200)
    expect(mocked.notification.findMany).toHaveBeenCalledWith({
      where: { customerId: 7 },
      orderBy: [{ readAt: 'asc' }, { createdAt: 'desc' }],
    })
    expect(res.body).toHaveLength(1)
  })

  it('200 empty list for a customer with no notifications', async () => {
    mocked.notification.findMany.mockResolvedValueOnce([])
    const res = await authed(request(app).get('/notifications/me'))
    expect(res.status).toBe(200)
    expect(res.body).toEqual([])
  })
})

describe('POST /notifications/:id/read', () => {
  it('200 marks an unread notification read and stamps readAt', async () => {
    mocked.notification.findUnique.mockResolvedValueOnce(row())
    mocked.notification.update.mockResolvedValueOnce(row({ readAt: new Date() }))
    const res = await authed(request(app).post('/notifications/1/read'))
    expect(res.status).toBe(200)
    expect(mocked.notification.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { readAt: expect.any(Date) },
    })
  })

  it('200 idempotent: already-read notification returns the row without re-writing', async () => {
    mocked.notification.findUnique.mockResolvedValueOnce(row({ readAt: new Date('2026-06-15T12:00:00Z') }))
    const res = await authed(request(app).post('/notifications/1/read'))
    expect(res.status).toBe(200)
    expect(mocked.notification.update).not.toHaveBeenCalled()
  })

  it('404 when the notification belongs to another customer', async () => {
    mocked.notification.findUnique.mockResolvedValueOnce(row({ customerId: 99 }))
    const res = await authed(request(app).post('/notifications/1/read'))
    expect(res.status).toBe(404)
    expect(mocked.notification.update).not.toHaveBeenCalled()
  })

  it('404 when the notification is system-scoped (customerId null)', async () => {
    mocked.notification.findUnique.mockResolvedValueOnce(row({ customerId: null }))
    const res = await authed(request(app).post('/notifications/1/read'))
    expect(res.status).toBe(404)
  })

  it('404 if the notification does not exist', async () => {
    mocked.notification.findUnique.mockResolvedValueOnce(null)
    const res = await authed(request(app).post('/notifications/9999/read'))
    expect(res.status).toBe(404)
  })

  it('401 with no caller identity', async () => {
    const res = await request(app).post('/notifications/1/read')
    expect(res.status).toBe(401)
  })
})
