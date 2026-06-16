// Block G — rating-submission tests. Prisma + outbox mocked; same pattern as
// orders.test.ts. The transaction passthrough mock means a successful create
// asserts BOTH the rating insert and the order.rated enqueue happened.

import request from 'supertest'
import type { Test as SupertestTest } from 'supertest'

type Role = 'CUSTOMER' | 'RESTAURANT_OWNER' | 'DELIVERY_AGENT' | 'ADMIN'
const authed = (req: SupertestTest, id = 7, role: Role = 'CUSTOMER') =>
  req.set('x-user-id', String(id)).set('x-user-role', role)

jest.mock('../src/config/db', () => {
  const prisma: Record<string, unknown> = {
    order: { findUnique: jest.fn() },
    rating: { create: jest.fn(), findUnique: jest.fn() },
    outboxEvent: { create: jest.fn() },
    $queryRaw: jest.fn(),
    $disconnect: jest.fn(),
  }
  prisma.$transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma))
  return { prisma }
})

jest.mock('../src/events/outbox', () => ({
  enqueueOutbox: jest.fn().mockResolvedValue('test-rating-event-id'),
}))

import { createApp } from '../src/app'
import { prisma } from '../src/config/db'
import { enqueueOutbox } from '../src/events/outbox'

const app = createApp()
const mocked = prisma as unknown as {
  order: { findUnique: jest.Mock }
  rating: { create: jest.Mock; findUnique: jest.Mock }
}
const mockedEnqueue = enqueueOutbox as jest.Mock

const deliveredOrder = (overrides: Record<string, unknown> = {}) => ({
  id: 50,
  customerId: 7,
  restaurantId: 99,
  status: 'DELIVERED',
  totalCents: 1500,
  createdAt: new Date('2026-06-16T00:00:00Z'),
  updatedAt: new Date('2026-06-16T00:00:00Z'),
  ...overrides,
})

const sampleRating = (overrides: Record<string, unknown> = {}) => ({
  id: 1,
  orderId: 50,
  customerId: 7,
  restaurantId: 99,
  driverId: null,
  restaurantRating: 5,
  driverRating: 4,
  comment: 'great pizza',
  createdAt: new Date('2026-06-16T01:00:00Z'),
  ...overrides,
})

afterEach(() => {
  jest.clearAllMocks()
})

describe('POST /orders/:id/rate', () => {
  it('201 on first valid rating; enqueues order.rated in the same tx', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(deliveredOrder())
    mocked.rating.findUnique.mockResolvedValueOnce(null)
    mocked.rating.create.mockResolvedValueOnce(sampleRating())

    const res = await authed(
      request(app).post('/orders/50/rate').send({
        restaurantRating: 5,
        driverRating: 4,
        comment: 'great pizza',
      }),
    )

    expect(res.status).toBe(201)
    expect(mocked.rating.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 50,
        customerId: 7,
        restaurantId: 99,
        restaurantRating: 5,
        driverRating: 4,
        comment: 'great pizza',
      }),
    })
    expect(mockedEnqueue).toHaveBeenCalledTimes(1)
    expect(mockedEnqueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: 'order.rated',
        payload: expect.objectContaining({
          orderId: 50,
          restaurantId: 99,
          restaurantRating: 5,
          driverRating: 4,
        }),
      }),
      expect.any(String),
    )
  })

  it('403 if the caller is not this order\'s customer', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(deliveredOrder({ customerId: 999 }))
    const res = await authed(
      request(app).post('/orders/50/rate').send({ restaurantRating: 5 }),
    )
    expect(res.status).toBe(403)
    expect(mocked.rating.create).not.toHaveBeenCalled()
    expect(mockedEnqueue).not.toHaveBeenCalled()
  })

  it('409 if the order is not yet DELIVERED', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(deliveredOrder({ status: 'OUT_FOR_DELIVERY' }))
    const res = await authed(
      request(app).post('/orders/50/rate').send({ restaurantRating: 5 }),
    )
    expect(res.status).toBe(409)
    expect(res.body.error).toMatch(/DELIVERED/)
    expect(mockedEnqueue).not.toHaveBeenCalled()
  })

  it('409 if the order was already rated', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(deliveredOrder())
    mocked.rating.findUnique.mockResolvedValueOnce(sampleRating())
    const res = await authed(
      request(app).post('/orders/50/rate').send({ restaurantRating: 5 }),
    )
    expect(res.status).toBe(409)
    expect(mocked.rating.create).not.toHaveBeenCalled()
  })

  it('404 if the order does not exist', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(null)
    const res = await authed(
      request(app).post('/orders/9999/rate').send({ restaurantRating: 5 }),
    )
    expect(res.status).toBe(404)
  })

  it('400 if restaurantRating is below 1', async () => {
    const res = await authed(
      request(app).post('/orders/50/rate').send({ restaurantRating: 0 }),
    )
    expect(res.status).toBe(400)
    expect(mocked.order.findUnique).not.toHaveBeenCalled()
  })

  it('400 if restaurantRating is above 5', async () => {
    const res = await authed(
      request(app).post('/orders/50/rate').send({ restaurantRating: 6 }),
    )
    expect(res.status).toBe(400)
  })

  it('400 if restaurantRating is missing', async () => {
    const res = await authed(
      request(app).post('/orders/50/rate').send({ driverRating: 3 }),
    )
    expect(res.status).toBe(400)
  })

  it('403 if the caller is not a CUSTOMER', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(deliveredOrder())
    const res = await authed(
      request(app).post('/orders/50/rate').send({ restaurantRating: 5 }),
      99,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(403)
  })

  it('driverRating + comment are optional — restaurantRating alone is accepted', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(deliveredOrder())
    mocked.rating.findUnique.mockResolvedValueOnce(null)
    mocked.rating.create.mockResolvedValueOnce(sampleRating({ driverRating: null, comment: null }))

    const res = await authed(
      request(app).post('/orders/50/rate').send({ restaurantRating: 4 }),
    )

    expect(res.status).toBe(201)
    expect(mocked.rating.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        restaurantRating: 4,
        driverRating: null,
        comment: null,
      }),
    })
  })
})

describe('GET /orders/:id/rating', () => {
  it('200 returns the rating row', async () => {
    mocked.rating.findUnique.mockResolvedValueOnce(sampleRating())
    const res = await authed(request(app).get('/orders/50/rating'))
    expect(res.status).toBe(200)
    expect(res.body.restaurantRating).toBe(5)
  })

  it('404 if no rating exists yet', async () => {
    mocked.rating.findUnique.mockResolvedValueOnce(null)
    const res = await authed(request(app).get('/orders/50/rating'))
    expect(res.status).toBe(404)
  })
})
