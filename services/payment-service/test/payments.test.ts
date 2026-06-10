// integration tests for the HTTP layer with prisma mocked — no database needed.
// the mock factory below replaces `src/config/db`'s `prisma` export with jest.fn()s,
// so every controller → service → prisma call is inspectable and controllable.

import request from 'supertest'
import { Prisma } from '@prisma/client'

jest.mock('../src/config/db', () => ({
  prisma: {
    payment: {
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
  payment: {
    create: jest.Mock
    findMany: jest.Mock
    findUnique: jest.Mock
    update: jest.Mock
    delete: jest.Mock
  }
  $queryRaw: jest.Mock
}

const samplePayment = {
  id: 1,
  orderId: 42,
  amountCents: 2599,
  status: 'PENDING' as const,
  provider: 'fake',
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
    expect(res.body).toEqual({ status: 'ok', service: 'payment-service', db: 'up' })
  })

  it('503 when db query rejects', async () => {
    mocked.$queryRaw.mockRejectedValueOnce(new Error('conn refused'))
    const res = await request(app).get('/health')
    expect(res.status).toBe(503)
    expect(res.body.db).toBe('down')
  })
})

describe('POST /payments', () => {
  it('201 on valid payload', async () => {
    mocked.payment.create.mockResolvedValueOnce(samplePayment)
    const res = await request(app)
      .post('/payments')
      .send({ orderId: 42, amountCents: 2599 })
    expect(res.status).toBe(201)
    expect(res.body.id).toBe(1)
    expect(mocked.payment.create).toHaveBeenCalledWith({
      data: { orderId: 42, amountCents: 2599 },
    })
  })

  it('400 on invalid payload (Zod validator runs before prisma)', async () => {
    const res = await request(app)
      .post('/payments')
      .send({ orderId: -1, amountCents: 0 })
    expect(res.status).toBe(400)
    expect(res.body.error).toHaveProperty('orderId')
    expect(res.body.error).toHaveProperty('amountCents')
    expect(mocked.payment.create).not.toHaveBeenCalled()
  })

  it('400 when status is not a valid enum value', async () => {
    const res = await request(app)
      .post('/payments')
      .send({ orderId: 42, amountCents: 2599, status: 'NOT_A_STATUS' })
    expect(res.status).toBe(400)
    expect(res.body.error).toHaveProperty('status')
  })
})

describe('GET /payments', () => {
  it('returns list (no filter)', async () => {
    mocked.payment.findMany.mockResolvedValueOnce([samplePayment])
    const res = await request(app).get('/payments')
    expect(res.status).toBe(200)
    expect(res.body).toHaveLength(1)
    expect(mocked.payment.findMany).toHaveBeenCalledWith({
      where: undefined,
      orderBy: { createdAt: 'desc' },
    })
  })

  it('filters by orderId query param', async () => {
    mocked.payment.findMany.mockResolvedValueOnce([samplePayment])
    const res = await request(app).get('/payments?orderId=42')
    expect(res.status).toBe(200)
    expect(mocked.payment.findMany).toHaveBeenCalledWith({
      where: { orderId: 42 },
      orderBy: { createdAt: 'desc' },
    })
  })

  it('400 on garbage orderId query', async () => {
    const res = await request(app).get('/payments?orderId=abc')
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('orderId must be a positive integer')
    expect(mocked.payment.findMany).not.toHaveBeenCalled()
  })
})

describe('GET /payments/:id', () => {
  it('200 when found', async () => {
    mocked.payment.findUnique.mockResolvedValueOnce(samplePayment)
    const res = await request(app).get('/payments/1')
    expect(res.status).toBe(200)
    expect(res.body.id).toBe(1)
    expect(mocked.payment.findUnique).toHaveBeenCalledWith({ where: { id: 1 } })
  })

  it('400 on non-numeric id (parseId guard)', async () => {
    const res = await request(app).get('/payments/abc')
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('id must be a positive integer')
    expect(mocked.payment.findUnique).not.toHaveBeenCalled()
  })

  it('404 when service throws NotFound', async () => {
    mocked.payment.findUnique.mockResolvedValueOnce(null)
    const res = await request(app).get('/payments/9999')
    expect(res.status).toBe(404)
    expect(res.body.error).toBe('payment not found')
  })
})

describe('PATCH /payments/:id', () => {
  it('200 on status transition PENDING -> SUCCEEDED', async () => {
    mocked.payment.update.mockResolvedValueOnce({ ...samplePayment, status: 'SUCCEEDED' })
    const res = await request(app).patch('/payments/1').send({ status: 'SUCCEEDED' })
    expect(res.status).toBe(200)
    expect(res.body.status).toBe('SUCCEEDED')
    expect(mocked.payment.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { status: 'SUCCEEDED' },
    })
  })

  it('404 when prisma raises P2025 (record not found)', async () => {
    mocked.payment.update.mockRejectedValueOnce(prismaError('P2025'))
    const res = await request(app).patch('/payments/9999').send({ status: 'FAILED' })
    expect(res.status).toBe(404)
  })
})

describe('DELETE /payments/:id', () => {
  it('204 on success', async () => {
    mocked.payment.delete.mockResolvedValueOnce(samplePayment)
    const res = await request(app).delete('/payments/1')
    expect(res.status).toBe(204)
    expect(res.body).toEqual({})
    expect(mocked.payment.delete).toHaveBeenCalledWith({ where: { id: 1 } })
  })

  it('404 when prisma raises P2025', async () => {
    mocked.payment.delete.mockRejectedValueOnce(prismaError('P2025'))
    const res = await request(app).delete('/payments/9999')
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
