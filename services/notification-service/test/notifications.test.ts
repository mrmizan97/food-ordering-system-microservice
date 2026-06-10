// integration tests for the HTTP layer with prisma mocked — no database needed.
// the mock factory below replaces `src/config/db`'s `prisma` export with jest.fn()s,
// so every controller → service → prisma call is inspectable and controllable.

import request from 'supertest'
import { Prisma } from '@prisma/client'

jest.mock('../src/config/db', () => ({
  prisma: {
    notification: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    $queryRaw: jest.fn(),
    $disconnect: jest.fn(),
  },
}))

// import AFTER the mock so the service picks up the mocked prisma
import { createApp } from '../src/app'
import { prisma } from '../src/config/db'

const app = createApp()
const mocked = prisma as unknown as {
  notification: {
    create: jest.Mock
    findMany: jest.Mock
    findUnique: jest.Mock
    update: jest.Mock
    delete: jest.Mock
  }
  $queryRaw: jest.Mock
}

const sampleNotification = {
  id: 1,
  type: 'order.created',
  recipient: 'mizan@test.com',
  payload: { orderId: 42, totalCents: 1599 },
  sentAt: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
}

// helper to build the Prisma error class used by the error handler's instanceof check
const prismaError = (code: string, msg = 'mock prisma error') =>
  new Prisma.PrismaClientKnownRequestError(msg, { code, clientVersion: '5.22.0' })

describe('GET /health', () => {
  it('200 when db query resolves', async () => {
    mocked.$queryRaw.mockResolvedValueOnce([{ '?column?': 1 }])
    const res = await request(app).get('/health')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ status: 'ok', service: 'notification-service', db: 'up' })
  })

  it('503 when db query rejects', async () => {
    mocked.$queryRaw.mockRejectedValueOnce(new Error('conn refused'))
    const res = await request(app).get('/health')
    expect(res.status).toBe(503)
    expect(res.body.db).toBe('down')
  })
})

describe('POST /notifications', () => {
  it('201 on valid payload', async () => {
    mocked.notification.create.mockResolvedValueOnce(sampleNotification)
    const res = await request(app)
      .post('/notifications')
      .send({
        type: 'order.created',
        recipient: 'mizan@test.com',
        payload: { orderId: 42, totalCents: 1599 },
      })
    expect(res.status).toBe(201)
    expect(res.body.id).toBe(1)
    expect(mocked.notification.create).toHaveBeenCalledWith({
      data: {
        type: 'order.created',
        recipient: 'mizan@test.com',
        payload: { orderId: 42, totalCents: 1599 },
      },
    })
  })

  it('201 without payload (column default {} applies in DB)', async () => {
    mocked.notification.create.mockResolvedValueOnce({ ...sampleNotification, payload: {} })
    const res = await request(app)
      .post('/notifications')
      .send({ type: 'payment.succeeded', recipient: '+8801711000000' })
    expect(res.status).toBe(201)
    expect(mocked.notification.create).toHaveBeenCalledWith({
      data: { type: 'payment.succeeded', recipient: '+8801711000000' },
    })
  })

  it('400 on invalid payload (Zod validator runs before prisma)', async () => {
    const res = await request(app)
      .post('/notifications')
      .send({ type: '', recipient: '' })
    expect(res.status).toBe(400)
    expect(res.body.error).toHaveProperty('type')
    expect(res.body.error).toHaveProperty('recipient')
    expect(mocked.notification.create).not.toHaveBeenCalled()
  })
})

describe('GET /notifications', () => {
  it('returns list ordered by createdAt desc', async () => {
    mocked.notification.findMany.mockResolvedValueOnce([sampleNotification])
    const res = await request(app).get('/notifications')
    expect(res.status).toBe(200)
    expect(res.body).toHaveLength(1)
    expect(mocked.notification.findMany).toHaveBeenCalledWith({ orderBy: { createdAt: 'desc' } })
  })
})

describe('GET /notifications/:id', () => {
  it('200 when found', async () => {
    mocked.notification.findUnique.mockResolvedValueOnce(sampleNotification)
    const res = await request(app).get('/notifications/1')
    expect(res.status).toBe(200)
    expect(res.body.id).toBe(1)
    expect(mocked.notification.findUnique).toHaveBeenCalledWith({ where: { id: 1 } })
  })

  it('400 on non-numeric id (parseId guard)', async () => {
    const res = await request(app).get('/notifications/abc')
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('id must be a positive integer')
    expect(mocked.notification.findUnique).not.toHaveBeenCalled()
  })

  it('404 when service throws NotFound', async () => {
    mocked.notification.findUnique.mockResolvedValueOnce(null)
    const res = await request(app).get('/notifications/9999')
    expect(res.status).toBe(404)
    expect(res.body.error).toBe('notification not found')
  })
})

describe('PATCH /notifications/:id', () => {
  it('200 on success (marking sentAt)', async () => {
    const sentAt = new Date('2026-06-01T12:00:00Z')
    mocked.notification.update.mockResolvedValueOnce({ ...sampleNotification, sentAt })
    const res = await request(app).patch('/notifications/1').send({ sentAt: sentAt.toISOString() })
    expect(res.status).toBe(200)
    expect(mocked.notification.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { sentAt },
    })
  })

  it('404 when prisma raises P2025 (record not found)', async () => {
    mocked.notification.update.mockRejectedValueOnce(prismaError('P2025'))
    const res = await request(app).patch('/notifications/9999').send({ type: 'order.confirmed' })
    expect(res.status).toBe(404)
  })
})

describe('DELETE /notifications/:id', () => {
  it('204 on success', async () => {
    mocked.notification.delete.mockResolvedValueOnce(sampleNotification)
    const res = await request(app).delete('/notifications/1')
    expect(res.status).toBe(204)
    expect(res.body).toEqual({})
    expect(mocked.notification.delete).toHaveBeenCalledWith({ where: { id: 1 } })
  })

  it('404 when prisma raises P2025', async () => {
    mocked.notification.delete.mockRejectedValueOnce(prismaError('P2025'))
    const res = await request(app).delete('/notifications/9999')
    expect(res.status).toBe(404)
  })
})

describe('x-request-id (correlation middleware)', () => {
  it('echoes a caller-supplied id', async () => {
    mocked.$queryRaw.mockResolvedValueOnce([{ '?column?': 1 }])
    const res = await request(app).get('/health').set('x-request-id', 'my-trace-123')
    expect(res.headers['x-request-id']).toBe('my-trace-123')
  })

  it('generates a UUID when missing', async () => {
    mocked.$queryRaw.mockResolvedValueOnce([{ '?column?': 1 }])
    const res = await request(app).get('/health')
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/)
  })
})
